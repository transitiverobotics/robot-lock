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

const updateSystemPrompt = (lockedBy) => {
  currentLockStatus = lockedBy;
  let promptStatus = ""
  
  if (lockedBy) {
    promptStatus = `🔒 LOCKED by ${lockedBy}`;
  }

  try {
    const homeDir = os.homedir();
    const statusFile = path.join(homeDir, '.robot-lock-status');
    
    // Write status to file that bash can read
    fs.writeFileSync(statusFile, promptStatus);
    
    log.debug('Updated system prompt file:', statusFile);
  } catch (error) {
    log.error('Failed to update system prompt:', error.message);
  }
};

// Setup bash integration automatically
const setupBashIntegration = () => {
  try {
    const homeDir = os.homedir();
    const bashrc = path.join(homeDir, '.bashrc');
    const statusFile = path.join(homeDir, '.robot-lock-status');
    
    // Create initial status file
    if (!fs.existsSync(statusFile)) {
      fs.writeFileSync(statusFile, '');
    }
    
    // Check if integration is already set up
    let bashrcContent = '';
    if (fs.existsSync(bashrc)) {
      bashrcContent = fs.readFileSync(bashrc, 'utf8');
    }
    
    if (!bashrcContent.includes('robot-lock-status')) {
      const integration = `
# Robot lock status integration (added by robot-lock capability)
# Save original PS1 if not already saved
if [[ -z "$ORIGINAL_PS1" ]]; then
    export ORIGINAL_PS1="$PS1"
fi

__update_robot_prompt() {
    local status=""
    if [[ -f "$HOME/.robot-lock-status" ]]; then
      status=$(cat "$HOME/.robot-lock-status" 2>/dev/null)
      if [[ -n "$status" ]]; then
          status="[$status] "
      fi
    fi
    export PS1="$status$ORIGINAL_PS1"
}

# Update prompt before each command (only add if not already present)
if [[ "$PROMPT_COMMAND" != *"__update_robot_prompt"* ]]; then
    export PROMPT_COMMAND="__update_robot_prompt\${PROMPT_COMMAND:+;\$PROMPT_COMMAND}"
fi
`;
      
      fs.appendFileSync(bashrc, integration);
      log.info('Added robot lock status integration to ~/.bashrc');
      log.info('To apply immediately, run: source ~/.bashrc');
    }
    
  } catch (error) {
    log.error('Failed to setup bash integration:', error.message);
  }
};

let mqttSync;
mqttClient.once('connect', (connack) => {
  log.debug('connected to mqtt broker', connack);

  // Setup bash integration on first run
  setupBashIntegration();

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