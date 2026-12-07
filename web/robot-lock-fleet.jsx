import React, { useState, useEffect } from 'react';
import _ from 'lodash';

import { createWebComponent, useTransitive, getLogger, pathToTopic, decodeJWT, mergeVersions}
  from '@transitive-sdk/utils-web';
import { Lock } from './Lock';
import { Reservations } from './Reservations';
import { Col, Container, Row, Stack } from 'react-bootstrap';

const log = getLogger('webrtc-video');
log.setLevel('debug');

const [scope, capabilityName] = TR_PKG_NAME.split('/');

const STALE_THRESHOLD = 3 * 24 * 60 * 60 * 1e3;
const WARNING_THRESHOLD = 1.15 * 60 * 1e3;

/** get heartbeat level (index into `levels`) */
export const heartbeatLevel = (heartbeat) => {
  const timediff = Date.now() - (new Date(heartbeat));
  return timediff > STALE_THRESHOLD ? 2
  : timediff > WARNING_THRESHOLD ? 1
  : 0;
}

const compareHeartbeat = (a, b) =>
  heartbeatLevel(a.status?.heartbeat) - heartbeatLevel(b.status?.heartbeat);

const Fleet = ({jwt, id, host, ssl}) => {
  const { mqttSync, data, ready, StatusComponent } =
  useTransitive({ jwt, id, host, ssl,
      capability: TR_PKG_NAME,
      versionNS: TR_PKG_VERSION_NS
    });

  useEffect(() => {
      if (!mqttSync) return;
      const anyDevice =
        pathToTopic([id, '+', scope, capabilityName, TR_PKG_VERSION_NS]);
      mqttSync.subscribe(`${anyDevice}/device`);
      mqttSync.subscribe(`/${id}/+/@transitive-robotics/_robot-agent/+/status/runningPackages/#`,
        (err) => err && log.warn(err));
      mqttSync.subscribe(`/${id}/+/@transitive-robotics/_robot-agent/+/info`,
        (err) => err && log.warn(err));
    }, [mqttSync]);

  if (!ready || !data) return <StatusComponent />;

  // merge all robot-agent versions' data and sort by hostname
  const fleetWithLockCapability = _.map(data[id], (device, deviceId) => {
      if (deviceId.startsWith('_')) return; // ignore _fleet
      const agentData = device?.['@transitive-robotics']?.['_robot-agent'];
      return {
        id: deviceId,
        status: mergeVersions(agentData, 'status').status,
        info: mergeVersions(agentData, 'info').info,
      }
    }).filter(Boolean)
      .filter(d => d?.status?.runningPackages?.[scope]?.[capabilityName])
      .sort((a, b) => a.info.os?.hostname?.localeCompare(b.info.os?.hostname))
      .sort(compareHeartbeat);

  const currentUser = decodeJWT(jwt)?.userId || 'portal user';

  return <Container fluid className='p-3'>
    {fleetWithLockCapability.map((robot) => 
      <Row key={robot.id} className='align-items-center mb-3'>
        <Col className='fw-bold' sm='auto'>
          {robot?.info?.os?.hostname || robot.id}
        </Col>
        <Col className=''>
          <Lock mqttSync={mqttSync} data={data}
            prefixVersion={`/${id}/${robot.id}/${scope}/${capabilityName}/${TR_PKG_VERSION_NS}`}
            currentUser={currentUser}
          />
        </Col>
        <Col xs='12'>
          <Reservations mqttSync={mqttSync} data={data}
            prefixVersion={`/${id}/${robot.id}/${scope}/${capabilityName}/${TR_PKG_VERSION_NS}`}
            currentUser={currentUser}
          />
        </Col>
      </Row>
    )}
  </Container>;
};

const url = (document.currentScript?.src || import.meta?.url)?.replace(/(\.(?:esm\.)?js)(\?.*)?$/, '.css$2');
createWebComponent(Fleet, `${capabilityName}-fleet`, TR_PKG_VERSION, { stylesheets: [
  url,
  'https://cdn.jsdelivr.net/gh/transitiverobotics/transitive-utils@0.8.3/web/css/bootstrap_transitive-bs-root.min.css'
]});
