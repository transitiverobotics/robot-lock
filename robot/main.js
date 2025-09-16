'use strict';

const mqtt = require('mqtt');
const { MqttSync, getLogger, getPackageVersionNamespace } =
  require('@transitive-sdk/utils');
const _ = require('lodash');
const fs = require('fs');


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

// const capabilityDir = `${os.homedir()}/.transitive/packages/${process.env.npm_package_name}`;
const statusFile = '../../../../.robot-lock-status';

let currentLockStatus = null;

// Updates the system prompt file with the current lock status
const updateSystemPrompt = (lockedBy) => {
  log.info('Updating system prompt, lockedBy:', lockedBy);
  currentLockStatus = lockedBy;
  let promptStatus = ""
  
  if (lockedBy) {
    promptStatus = `[🔒 LOCKED by ${lockedBy}] `;
  }

  try {
    // Write status to file
    fs.writeFileSync(statusFile, promptStatus);    
    log.debug('Successfully updated system prompt file:', statusFile);
  } catch (error) {
    log.error('Failed to update system prompt:', error.message);
  }
};

// Creates a script that can be sourced to show lock status in the prompt
const setupBashIntegration = () => {
  try {
    log.info('Setting up bash integration...');    
    const integrationScript ='../../../../robot-lock-prompt.sh';
    
     // Create initial status file
    if (!fs.existsSync(statusFile)) {
      log.info('Creating initial status file:', statusFile);
      fs.writeFileSync(statusFile, '');
      log.info('Status file created successfully');
    } else {
      log.info('Status file already exists');
    }
    
 // Create the shell integration script
        const shellScript = `#!/bin/bash
# Robot lock status integration script

# Directory where this script lives
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"

# Status file is always next to this script
export ROBOT_LOCK_STATUS_FILE="$SCRIPT_DIR/.robot-lock-status"

# Function to get robot lock status
get_robot_lock_status() {
    if [ -f "$ROBOT_LOCK_STATUS_FILE" ]; then
        cat "$ROBOT_LOCK_STATUS_FILE" 2>/dev/null
    fi
}

# Add to PS1 if not already present
if [[ "$PS1" != *"get_robot_lock_status"* ]]; then
    PS1="\\$(get_robot_lock_status)$PS1"
fi
`;
    
    fs.writeFileSync(integrationScript, shellScript);
    log.info('Shell integration script created successfully');
    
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
  mqttSync.data.subscribePath('/lockedBy', updateSystemPrompt);
  updateSystemPrompt(mqttSync.data.getByTopic('/lockedBy'));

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