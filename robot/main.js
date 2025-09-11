'use strict';

const mqtt = require('mqtt');
const { MqttSync, getLogger, getPackageVersionNamespace } =
  require('@transitive-sdk/utils');
const _ = require('lodash');

const log = getLogger('main');
log.setLevel('debug');

// Read config.versionNamespace from parent package.json to determine which
// version namespace to use: major, minor, or patch (default).
const version = getPackageVersionNamespace();
log.debug({version});

const MQTT_HOST = 'mqtt://localhost'; // the mqtt server provided by robot-agent
const mqttClient  = mqtt.connect(MQTT_HOST, {
  clientId: `${process.env.npm_package_name}/${version}`,
  username: JSON.stringify({
    version: process.env.npm_package_version,
  }),
  password: process.env.PASSWORD, // is set in startPackage.sh
});

mqttClient.on('error', console.log);
mqttClient.on('disconnect', console.log);

// ------------------------------------------------------------

// Function to update the terminal prompt with lock status
const fs = require('fs');
const os = require('os');
const path = require('path');

let currentLockStatus = null;

// Use /etc/profile.d for status file and integration
const SYSTEM_STATUS_FILE = '/etc/robot-lock-status';
const PROFILED_SCRIPT = '/etc/profile.d/robot-lock.sh';

const updateSystemPrompt = (lockedBy) => {
  currentLockStatus = lockedBy;
  const promptStatus = lockedBy ? `🔒 LOCKED by ${lockedBy}` : '';

  try {
    // Write status to file that bash can read
    fs.writeFileSync(SYSTEM_STATUS_FILE, promptStatus, { mode: 0o644 });
    log.debug('Updated system prompt file:', SYSTEM_STATUS_FILE);
  } catch (error) {
    log.error('Failed to update system prompt:', error.message);
  }
};

const setupProfileDIntegration = () => {
  try {
    // Create initial status file if not exists
    if (!fs.existsSync(SYSTEM_STATUS_FILE)) {
      fs.writeFileSync(SYSTEM_STATUS_FILE, '', { mode: 0o644 });
    }

    // Create /etc/profile.d/robot-lock.sh, replacing PROMPT_COMMAND with inline $(...) PS1
    const integration = `
# Robot lock status integration (added by robot-lock capability)
if [ -z "$ORIGINAL_PS1" ]; then
    export ORIGINAL_PS1="$PS1"
fi

robot_lock_ps1_part='$(status=""; [ -f /etc/robot-lock-status ] && status=$(cat /etc/robot-lock-status 2>/dev/null); [ -n "$status" ] && echo "[$status] ")'
export PS1="\${robot_lock_ps1_part}\${ORIGINAL_PS1}"
`;

    // Always overwrite to ensure up-to-date config
    fs.writeFileSync(PROFILED_SCRIPT, integration, { mode: 0o755 });
    log.info('Wrote robot lock status integration to /etc/profile.d/robot-lock.sh');
    log.info('To apply immediately, run: source /etc/profile.d/robot-lock.sh');
  } catch (error) {
    log.error('Failed to setup profile.d integration:', error.message);
  }
};

let mqttSync;
mqttClient.once('connect', (connack) => {
  log.debug('connected to mqtt broker', connack);

  // Setup /etc/profile.d integration on first run
  setupProfileDIntegration();

  mqttSync = new MqttSync({mqttClient, ignoreRetain: true,
    // Slices off the first N fields of the topic, i.e., our client NS
    // "/org/device/@scope/name/version":
    sliceTopic: 5
  });

  mqttSync.publish('/lockedBy');
  mqttSync.data.subscribePath(`/lockedBy`, (value, key) => {
    log.info('Locked by user:', value);
    updateSystemPrompt(value);
  });

  // totally optional: a handy tool for runtime control from the console
  ttyListener();
});


// for debugging: a handy command palette when running in a terminal
const ttyListener = () => {
  process.stdin.isTTY && process.stdin.on('data', (buffer) => {
    const key = buffer.toString().trim();
    switch (key[0]) {
      case 'l': // lock the robot
        mqttSync.data.update(`/lockedBy`, 'console-user');
        mqttSync.data.update(`/lockNote`, null);
        log.info('Robot locked from console');
        updateSystemPrompt('console-user');
        break;

      case 'u': // unlock the robot
        mqttSync.data.update(`/lockedBy`, null);
        mqttSync.data.update(`/lockNote`, null);
        log.info('Robot unlocked from console');
        updateSystemPrompt(null);
        break;

      case 'h': // help
        log.info('Commands: l=lock, u=unlock, h=help, q=quit');
        break;

      default:
    }
  });
}
