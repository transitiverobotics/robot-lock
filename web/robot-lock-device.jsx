import React, { useEffect } from 'react';

import { createWebComponent, useTransitive, getLogger, decodeJWT }
  from '@transitive-sdk/utils-web';

import './styles.css';

const log = getLogger('robot-lock');
log.setLevel('debug');

const [scope, capabilityName] = TR_PKG_NAME.split('/');

const Device = ({jwt, id, host, ssl}) => {
  const { mqttSync, data, ready, StatusComponent, prefixVersion } =
    useTransitive({ jwt, id, host, ssl,
      capability: TR_PKG_NAME,
      versionNS: TR_PKG_VERSION_NS
    });

  useEffect(() => {
      if (!mqttSync) return;
      mqttSync.subscribe(`${prefixVersion}/device`);
      mqttSync.subscribe(`${prefixVersion}/cloud`);
      mqttSync.publish(`${prefixVersion}/device/lockedBy`);
    }, [mqttSync]);

  if (!ready || !data) return <StatusComponent />;

  const deviceData = mqttSync?.data?.getByTopic(`${prefixVersion}/device`);
  const currentUser = decodeJWT(jwt)?.id;

  // Get lock status from data
  const lockedBy = deviceData?.lockedBy;
  const isLocked = lockedBy ? true : false;
  
  const canUnlock = isLocked && currentUser && lockedBy === currentUser;
  const canLock = !isLocked && currentUser;

  const handleLock = () => {
    if (!mqttSync || !ready) return;
    if (isLocked) {
      log.warn(`Cannot lock: already locked by another user: ${lockedBy}`);
      return;
    }
    if (!currentUser) {
      log.warn('Cannot lock: no current user');
      return;
    }
    log.debug('Locking robot');
    mqttSync.data.update(`${prefixVersion}/device/lockedBy`, currentUser);
  };

  const handleUnLock = () => {
    if (!mqttSync || !ready) return;
    if (!isLocked) {
      log.warn('Cannot unlock: already unlocked');
      return;
    }
    if (lockedBy !== currentUser) {
      log.warn(`Cannot unlock: locked by another user: ${lockedBy}`);
      return;
    }
    log.debug('Unlocking robot');
    mqttSync.data.update(`${prefixVersion}/device/lockedBy`, null);
  };

  log.debug({prefixVersion, data, TR_PKG_NAME, TR_PKG_VERSION_NS});

  return <div>
    <div 
      className={`lock-badge ${isLocked ? 'locked' : 'unlocked'} ${canLock || canUnlock ? 'can-interact' : 'cannot-interact'}`}
      onClick={canUnlock ? handleUnLock : canLock ? handleLock : undefined}
    >
      <div className="lock-status-text">
        {isLocked ? 'LOCKED' : 'UNLOCKED'}
      </div>
      {isLocked && lockedBy && (
        <div className="locked-by-text">
          Locked by: {lockedBy === currentUser ? 'YOU' : lockedBy}
        </div>
      )}
    </div>
    
  </div>;
};
const url = (document.currentScript?.src || import.meta?.url)?.replace(/(\.(?:esm\.)?js)(\?.*)?$/, '.css$2');
createWebComponent(Device, `${capabilityName}-device`, TR_PKG_VERSION, { stylesheets: [
  url,
]});
