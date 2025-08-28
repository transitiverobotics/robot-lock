'use strict';

const mqtt = require('mqtt');
const { MqttSync, getLogger, getPackageVersionNamespace } =
  require('@transitive-sdk/utils');
const _ = require('lodash');

// If you want to use ROS (1 or 2) we recommend you use our utility library
// by runnign `npm i @transitive-sdk/utils-ros` and uncommenting the following
// const { getForVersion } = require('@transitive-sdk/utils-ros');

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

let mqttSync;
mqttClient.once('connect', (connack) => {
  log.debug('connected to mqtt broker', connack);

  mqttSync = new MqttSync({mqttClient, ignoreRetain: true,
    // Slices off the first N fields of the topic, i.e., our client NS
    // "/org/device/@scope/name/version":
    sliceTopic: 5
  });

  mqttSync.publish('/device/lockedBy');
  mqttSync.data.subscribePath(`/device/lockedBy`, (value, key) => {
    log.info('Locked by user:', value);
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
      mqttSync.data.update(`/device/lockedBy`, 'console-user');
      log.info('Robot locked from console');
      break;

      case 'u': // unlock the robot
      mqttSync.data.update(`/device/lockedBy`, null);
      log.info('Robot unlocked from console');
      break;

      case 'h': // help
      log.info('Commands: l=lock, u=unlock, h=help');
      break;

      default:
    }
  });
}