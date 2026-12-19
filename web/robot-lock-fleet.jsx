import React, { useState, useEffect } from 'react';
import _ from 'lodash';

import { createWebComponent, useTransitive, getLogger, pathToTopic, decodeJWT, mergeVersions}
  from '@transitive-sdk/utils-web';
import { Lock } from './components/Lock';
import { FleetDayView } from './components/FleetDayView';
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

/** Returns the fleet's robots running the lock capability, sorted for display. */
const getFleetRobots = (data, org) =>
  _.map(data[org], (device, deviceId) => {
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
  const fleetWithLockCapability = getFleetRobots(data, id);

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
      </Row>
    )}
  </Container>;
};

const FleetReservations = ({jwt, id, host, ssl}) => {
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
      // Reservations for every robot, e.g. /org/+/scope/cap/version/reservations/#
      mqttSync.subscribe(`${anyDevice}/reservations`,
        (err) => err && log.warn(err));
    }, [mqttSync]);

  if (!ready || !data) return <StatusComponent />;

  const robots = getFleetRobots(data, id);
  const robotsForView = robots.map((robot) => ({
    id: robot.id,
    name: robot?.info?.os?.hostname || robot.id,
  }));
  const reservationsByRobot = {};
  robots.forEach((robot) => {
    reservationsByRobot[robot.id] =
      _.get(data, [id, robot.id, scope, capabilityName, TR_PKG_VERSION_NS,
        'reservations']) || {};
  });

  const currentUser = decodeJWT(jwt)?.userId || 'portal user';

  /** Publishes a reservation created from the fleet day view to that robot's topic. */
  const handleCreateReservation = (robotId, reservation) => {
    const reservationId =
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const topic =
      `/${id}/${robotId}/${scope}/${capabilityName}/${TR_PKG_VERSION_NS}/reservations/${reservationId}`;
    mqttSync.publish(topic, {atomic: true});
    mqttSync.data.update(topic, {
      by: currentUser,
      start: reservation.start,
      end: reservation.end,
      message: reservation.message,
      recurrence: reservation.recurrence,
    });
  };

  /** Publishes a reservation edited from the fleet day view to that robot's topic. */
  const handleUpdateReservation = (robotId, reservationId, reservation) => {
    const topic =
      `/${id}/${robotId}/${scope}/${capabilityName}/${TR_PKG_VERSION_NS}/reservations/${reservationId}`;
    mqttSync.publish(topic, {atomic: true});
    mqttSync.data.update(topic, {
      by: currentUser,
      start: reservation.start,
      end: reservation.end,
      message: reservation.message,
      recurrence: reservation.recurrence,
    });
  };

  return <Container fluid className='p-3'>
    <FleetDayView
      robots={robotsForView}
      reservationsByRobot={reservationsByRobot}
      currentUser={currentUser}
      onCreateReservation={handleCreateReservation}
      onUpdateReservation={handleUpdateReservation}
    />
  </Container>;
};



const url = (document.currentScript?.src || import.meta?.url)?.replace(/(\.(?:esm\.)?js)(\?.*)?$/, '.css$2');
createWebComponent(Fleet, `${capabilityName}-fleet`, TR_PKG_VERSION,
  { stylesheets: [ url ]});

createWebComponent(FleetReservations, `${capabilityName}-fleet-reservations`, TR_PKG_VERSION,
  { stylesheets: [ url ]});

window.transitive = {...window.transitive,
  [`${capabilityName}-fleet`]: {
    // title: 'Remote Teleop',
    widgets: {
      [`${capabilityName}-fleet-reservations`]: {
        title: 'Fleet Reservations',
        scope: 'fleet',
        description: 'A fleet-wide timeline of all robot reservations.',
        react: FleetReservations
      }
    },
  }
};
