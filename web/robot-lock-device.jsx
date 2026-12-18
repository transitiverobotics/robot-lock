import React from 'react';

import _ from 'lodash';

import { createWebComponent, useTransitive, getLogger, decodeJWT }
  from '@transitive-sdk/utils-web';

import './components/styles.css';
import { Lock } from './components/Lock';
import { Reservations } from './components/Reservations';

const log = getLogger('robot-lock');
log.setLevel('debug');

const [scope, capabilityName] = TR_PKG_NAME.split('/');

const Device = ({jwt, id, host, ssl}) => {

  const { mqttSync, data, ready, StatusComponent, prefixVersion } =
    useTransitive({ jwt, id, host, ssl,
      capability: TR_PKG_NAME,
      versionNS: TR_PKG_VERSION_NS
    });

  const currentUser = decodeJWT(jwt)?.userId || 'portal user';

  if (!ready || !data) return <StatusComponent />;

  return <div className='p-2'>
    <Lock
      mqttSync={mqttSync}
      data={data}
      prefixVersion={prefixVersion}
      currentUser={currentUser}
    />
    <Reservations
      mqttSync={mqttSync}
      data={data}
      prefixVersion={prefixVersion}
      currentUser={currentUser}
    />
  </div>;
};


const url = (document.currentScript?.src || import.meta?.url)?.replace(/(\.(?:esm\.)?js)(\?.*)?$/, '.css$2');
createWebComponent(Device, `${capabilityName}-device`, TR_PKG_VERSION, { stylesheets: [
  url,
  'https://cdn.jsdelivr.net/gh/transitiverobotics/transitive-utils@0.8.3/web/css/bootstrap_transitive-bs-root.min.css'
]});
