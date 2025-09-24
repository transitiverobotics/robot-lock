import React, { useEffect, useState } from 'react';

import _ from 'lodash';
import { FloatingLabel, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';

import { getLogger, topicToPath } from '@transitive-sdk/utils-web';

const log = getLogger('robot-lock');
log.setLevel('debug');

export const Lock = ({mqttSync, data, prefixVersion, currentUser}) => {
  const [mylockMessage, setMylockMessage] = useState('');

  const lockTopic = `${prefixVersion}/lock`;

  useEffect(() => {
      if (!mqttSync) return;
      mqttSync.subscribe(lockTopic);
      mqttSync.publish(lockTopic, {atomic: true});
    }, [mqttSync]);

  const lock = _.get(data, topicToPath(lockTopic));
  const lockedByMe = currentUser && lock?.by === currentUser;
  const canToggle = currentUser && (lockedByMe || !lock?.by);

  const toggleLock = () => {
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
    <div className='d-flex align-items-center'>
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
          placement='top'
          overlay={<Tooltip>UserId field not set</Tooltip>}
          show={(lockedByMe && currentUser == 'Anonymous') ? undefined : false}
        >
          <span> {lockedByText}</span>
        </OverlayTrigger>
      </span>
      { lock && !lockedByMe && lock.message &&
        <span className='ms-1'>
          <OverlayTrigger
            placement='top'
            overlay={<Tooltip>{lock.message}</Tooltip>}
            show={lock.message.length > 25 ? undefined : false}
          >
            <span className='lock-note-text'>{lock.message || <i>(none)</i>}</span>
          </OverlayTrigger>
        </span>
      }
      { (!lock || lockedByMe) &&
        <OverlayTrigger
          placement='top'
          overlay={<Tooltip>To edit note, unlock, edit and then lock again</Tooltip>}
          show={lockedByMe ? undefined : false}
        >
          <FloatingLabel label='Optional lock note'>
            <Form.Control
              type="text"
              placeholder="Optional lock note"  // without this, label is always on top
              value={lockedByMe ? lock.message : mylockMessage}
              className='ms-2'
              size='sm'
              style={{maxWidth: '25ch'}}
              onChange={(e) => setMylockMessage(e.target.value)}
              disabled={lockedByMe}
            />
          </FloatingLabel>
        </OverlayTrigger>
      }
    </div>
  </div>;
};
