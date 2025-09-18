import React, { useEffect, useState } from 'react';

import _ from 'lodash';
import { Form, OverlayTrigger, Tooltip } from 'react-bootstrap';

import { createWebComponent, useTransitive, getLogger, decodeJWT, topicToPath }
  from '@transitive-sdk/utils-web';

import './styles.css';

const log = getLogger('robot-lock');
log.setLevel('debug');

const [scope, capabilityName] = TR_PKG_NAME.split('/');

const Device = ({jwt, id, host, ssl}) => {

  const [mylockMessage, setMylockMessage] = useState('');

  const { mqttSync, data, ready, StatusComponent, prefixVersion } =
    useTransitive({ jwt, id, host, ssl,
      capability: TR_PKG_NAME,
      versionNS: TR_PKG_VERSION_NS
    });

  const lockTopic = `${prefixVersion}/lock`;

  useEffect(() => {
      if (!mqttSync) return;
      mqttSync.subscribe(lockTopic);
      mqttSync.publish(lockTopic, {atomic: true});
    }, [mqttSync]);

  if (!ready || !data) return <StatusComponent />;

  const lock = _.get(data, topicToPath(lockTopic));
  const currentUser = decodeJWT(jwt)?.userId || 'Anonymous';
  const lockedByMe = currentUser && lock?.by === currentUser;
  const canToggle = currentUser && (lockedByMe || !lock?.by);

  const toggleLock = () => {
    if (!mqttSync || !ready) return;
    log.debug(lock?.by ? 'Unlocking robot' : 'Locking robot');
    mqttSync.data.update(lockTopic, lock?.by ? null :
      { by: currentUser, message: mylockMessage.trim() });
  };

  const statusText = lock ? 'LOCKED' : 'UNLOCKED';
  const statusClass = lock ? (lockedByMe ? 'text-warning' : 'text-danger') : 'text-success';
  const switchClass = lock ?
    (lockedByMe ? 'lock-switch-user-locked' : 'lock-switch-locked') :
    'lock-switch-unlocked';
  const lockedByText = lock ?
    ((lockedByMe && currentUser !== 'Anonymous') ? ' by you' : ` by ${lock.by}`) :
    '';

  return <div className={switchClass}>
    <div className="d-flex align-items-center">
      <span>
        <Form.Switch
          id='lock-switch'
          size='lg'
          checked={!!lock}
          disabled={!canToggle}
          onChange={toggleLock}
        />
      </span>
      <span className='ms-1'>
        <span className={`${statusClass} fw-bold`}>{statusText}</span>
        <OverlayTrigger
          placement="top"
          overlay={<Tooltip>UserId field not set</Tooltip>}
          show={(lockedByMe && currentUser == 'Anonymous') ? undefined : false}
        >
          <span> {lockedByText}</span>
        </OverlayTrigger>
      </span>
      { lock && !lockedByMe && lock.message &&
        <span className='ms-1'>
          <OverlayTrigger
            placement="top"
            overlay={<Tooltip>{lock.message}</Tooltip>}
            show={lock.message.length > 25 ? undefined : false}
          >
            <span className='lock-note-text'>{lock.message || <i>(none)</i>}</span>
          </OverlayTrigger>
        </span>
      }
    </div>
    <div>
      { (!lock || lockedByMe) &&
        <OverlayTrigger
          placement="top"
          overlay={<Tooltip>To edit note, unlock, edit and then lock again</Tooltip>}
          show={lockedByMe ? undefined : false}
        >
          <Form.Control
            id="note-input"
            type="input"
            value={lockedByMe ? lock.message : mylockMessage}
            placeholder="Optional lock note"
            className="mt-2"
            size="sm"
            style={{maxWidth: '25ch'}}
            onChange={(e) => setMylockMessage(e.target.value)}
            disabled={lockedByMe}
          />
        </OverlayTrigger>
      }
    </div>
  </div>;
};


const url = (document.currentScript?.src || import.meta?.url)?.replace(/(\.(?:esm\.)?js)(\?.*)?$/, '.css$2');
createWebComponent(Device, `${capabilityName}-device`, TR_PKG_VERSION, { stylesheets: [
  url,
]});
