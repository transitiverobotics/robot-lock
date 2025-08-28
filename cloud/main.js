const { Capability, getLogger } = require('@transitive-sdk/utils');
const log = getLogger('main');
log.setLevel('debug');

class CloudCapability extends Capability {

  constructor() {
    super(() => {
      log.debug(`starting cloud cap ${this.fullName}`);

      // subscribe to locks
      this.mqttSync.subscribe(`/+/+/${this.fullName}/device/lockedBy`);
      
      // log when lock changes
      this.data.subscribePath(`/+org/+deviceId/${this.fullName}/device/lockedBy`,
        (value, key, {org, deviceId, field}) => {
          log.info(`Device ${deviceId} was lockedBy by ${value} in org ${org}`);
        });
    });
  }
};

new CloudCapability();
