import React, { useEffect } from 'react';

import { createWebComponent, useTransitive, getLogger, decodeJWT }
  from '@transitive-sdk/utils-web';

import './styles.css';
import { Form, OverlayTrigger, Tooltip } from 'react-bootstrap';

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

  const currentUser = decodeJWT(jwt)?.userId;
  const lockedBy = deviceData?.lockedBy;
  const isLocked = lockedBy ? true : false;
  const lockedByMe = currentUser && lockedBy === currentUser;
  
  const canToggle = currentUser && ((isLocked && lockedByMe) || (!isLocked));

  const toggleLock = () => {
    if (!mqttSync || !ready) return;
    let user;
    if (isLocked) {
      log.debug('Unlocking robot');
      user = null;
    } else {
      log.debug('Locking robot');
      user = currentUser;
    }
    mqttSync.data.update(`${prefixVersion}/device/lockedBy`, user);
  };

  let statusText, statusClass, switchClass, lockedByText;
  if (isLocked){
    statusText = 'LOCKED';
    if (lockedByMe) {
      switchClass = 'lock-switch-user-locked';
      statusClass = 'text-warning';
      lockedByText = ' by you';
    } else {
      switchClass = 'lock-switch-locked';
      statusClass = 'text-danger';
      lockedByText = ` by ${lockedBy}`;
    }
  } else {
    statusText = 'UNLOCKED';
    switchClass = 'lock-switch-unlocked';
    statusClass = 'text-success';
    lockedByText = '';
  }

  return <div className={`d-flex align-items-center ${switchClass}`}>
    <OverlayTrigger
      placement="top"
      overlay={<Tooltip>Missing userId field in JWT</Tooltip>}
      show={currentUser ? false : undefined}
    >
      <span>
        <Form.Switch
          id='lock-switch'
          size='lg'
          checked={isLocked}
          disabled={!canToggle}
          onChange={toggleLock}
        />
      </span>
    </OverlayTrigger>
    <span className='ms-1'>
      <span className={`${statusClass} fw-bold`}>{statusText}</span>
      <span> {lockedByText}</span>     
    </span>
  </div>;
};


const url = (document.currentScript?.src || import.meta?.url)?.replace(/(\.(?:esm\.)?js)(\?.*)?$/, '.css$2');
createWebComponent(Device, `${capabilityName}-device`, TR_PKG_VERSION, { stylesheets: [
  url,
]});
