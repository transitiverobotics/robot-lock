const { Capability, getLogger } = require('@transitive-sdk/utils');
const log = getLogger('main');
log.setLevel('debug');

class CloudCapability extends Capability {

  constructor() {
    super(() => {
      log.debug(`starting cloud cap ${this.fullName}`);

      // subscribe to locks
      this.mqttSync.subscribe(`/+/+/${this.fullName}/lock`);
      
      // log when lock changes
      this.data.subscribePath(`/+org/+deviceId/${this.fullName}/lock`,
        (lock, key, {org, deviceId, field}) => {
          if (lock?.by){
            log.info(`Device ${deviceId} was locked by ${lock.by} in org ${org}`);
          } else {
            log.info(`Device ${deviceId} was unlocked in org ${org}`);
          }
        });
    });
  }
};

new CloudCapability();
