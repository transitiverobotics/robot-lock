import React, { useEffect } from 'react';

import { createWebComponent, useTransitive, getLogger, decodeJWT }
  from '@transitive-sdk/utils-web';

import './styles.css';
import { Form, OverlayTrigger, Tooltip } from 'react-bootstrap';

const log = getLogger('robot-lock');
log.setLevel('debug');

const [scope, capabilityName] = TR_PKG_NAME.split('/');

const Device = ({jwt, id, host, ssl}) => {
  const [myLockNote, setMyLockNote] = React.useState('');
  const { mqttSync, data, ready, StatusComponent, prefixVersion } =
    useTransitive({ jwt, id, host, ssl,
      capability: TR_PKG_NAME,
      versionNS: TR_PKG_VERSION_NS
    });
  const lockedTopic = `${prefixVersion}/lockedBy`;
  const lockNoteTopic = `${prefixVersion}/lockNote`;
  useEffect(() => {
      if (!mqttSync) return;
      mqttSync.publish(lockedTopic);
      mqttSync.publish(lockNoteTopic);
    }, [mqttSync]);

  if (!ready || !data) return <StatusComponent />;

  const lockedBy = mqttSync?.data?.getByTopic(lockedTopic);
  const lockNote = mqttSync?.data?.getByTopic(lockNoteTopic) || '';
  const currentUser = decodeJWT(jwt)?.userId || 'Anonymous';
  const lockedByMe = currentUser && lockedBy === currentUser;
  
  const canToggle = currentUser && (lockedByMe || !lockedBy);

  const toggleLock = () => {
    if (!mqttSync || !ready) return;
    log.debug(lockedBy ? 'Unlocking robot' : 'Locking robot');
    mqttSync.data.update(lockedTopic, lockedBy ? null : currentUser);
    mqttSync.data.update(lockNoteTopic, lockedBy ? null : myLockNote.trim() || null);
  };

  let statusText, statusClass, switchClass, lockedByText;
  if (lockedBy){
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

  return <div className={switchClass}>
    <div className="d-flex align-items-center">
      <OverlayTrigger
        placement="top"
        overlay={<Tooltip>Missing userId field in JWT</Tooltip>}
        show={currentUser ? false : undefined}
      >
        <span>
          <Form.Switch
            id='lock-switch'
            size='lg'
            checked={lockedBy}
            disabled={!canToggle}
            onChange={toggleLock}
          />
        </span>
      </OverlayTrigger>
      <span className='ms-1'>
        <span className={`${statusClass} fw-bold`}>{statusText}</span>
        <span> {lockedByText}</span>     
      </span>
      { lockedBy && !lockedByMe && lockNote &&
        <span className='ms-1'>
          <OverlayTrigger
            placement="top"
            overlay={<Tooltip>{lockNote}</Tooltip>}
            show={lockNote.length > 25 ? undefined : false}
          >
            <span className='lock-note-text'>{lockNote || <i>(none)</i>}</span>
          </OverlayTrigger>
        </span>
      }
    </div>
    <div>
      { (!lockedBy || lockedByMe) &&
        <OverlayTrigger
          placement="top"
          overlay={<Tooltip>To edit note, unlock, edit and then lock again</Tooltip>}
          show={lockedByMe ? undefined : false}
        >
          <Form.Control
            id="note-input"
            type="input"
            value={lockedByMe ? lockNote : myLockNote}
            placeholder="Optional lock note"
            className="mt-2"
            size="sm"
            style={{maxWidth: '25ch'}}
            onChange={(e) => setMyLockNote(e.target.value)}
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
