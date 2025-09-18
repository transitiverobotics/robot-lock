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

// find package folder (in dev: current directory)
const baseDir = process.cwd().startsWith('/home/transitive') ?
  '/home/transitive' : process.cwd();
const statusFile = `${baseDir}/.robot-lock-status`;
const lockFile = `${baseDir}/.robot-lock`;
const messageFile = `${baseDir}/.robot-lock-message`;

/** Updates the system prompt file with the current lock status */
const update = (lock = null) => {
  log.info('Updating:', lock);
  const promptStatus = lock ? `🔒 by ${lock.by} ` : '🔓 ';

  try {
    fs.writeFileSync(statusFile, promptStatus);
    if (lock) {
      fs.writeFileSync(lockFile, lock.by);
      fs.writeFileSync(messageFile, lock.message);
    } else {
      fs.rmSync(lockFile, {force: true});
      fs.rmSync(messageFile, {force: true});
    }
    log.debug('Successfully updated system prompt file:', statusFile);
  } catch (error) {
    log.error('Failed to update system prompt:', error.message);
  }
};


let mqttSync;
mqttClient.once('connect', (connack) => {
  log.debug('connected to mqtt broker', connack);

  update(); // create file with empty message

  mqttSync = new MqttSync({mqttClient, ignoreRetain: true,
    // Slices off the first N fields of the topic, i.e., our client NS
    // "/org/device/@scope/name/version":
    sliceTopic: 5
  });

  mqttSync.publish('/lock');
  mqttSync.data.subscribePath('/lock', update);
  update(mqttSync.data.getByTopic('/lock'));

  // totally optional: a handy tool for runtime control from the console
  ttyListener();
});


// for debugging: a handy command palette when running in a terminal
const ttyListener = () => {
  process.stdin.isTTY && process.stdin.on('data', (buffer) => {
    const key = buffer.toString().trim();
    switch (key[0]) {
      case 'l': // lock the robot
        mqttSync.data.update(`/lock`, {by: 'console-user', message: 'console-test'});
        log.info('Robot locked from console');
        break;

      case 'u': // unlock the robot
        mqttSync.data.update(`/lock`, null);
        log.info('Robot unlocked from console');
        break;

      case 'h': // help
        log.info('Commands: l=lock, u=unlock, h=help, q=quit');
        break;

      default:
    }
  });
}