'use strict';

const ibexpertConfig = require('./ibexpertConfig.cjs');
const ibexpertUdb = require('./ibexpertUdb.cjs');

/**
 * Resolve a origem das conexões cadastradas no IBExpert:
 * 1. User Database configurado no IBExpert (registro/IBExpert.ini) — config.fdb/ibexpert.udb;
 * 2. IBExpert.stg (formato clássico);
 * 3. User Database padrão (%APPDATA%\HK-Software\IBExpert\ibexpert.udb).
 */
async function readIbexpertSource({
  appDataPath,
  env = process.env,
  registryReader,
  firebirdModule,
} = {}) {
  const stg = ibexpertConfig.readIbexpertRegistrations({ appDataPath });
  const udbSettings = ibexpertUdb.discoverIbexpertUdbSettings({
    appDataPath,
    env,
    registryReader,
  });

  if (udbSettings && udbSettings.found) {
    const udb = await ibexpertUdb.readIbexpertUdbWithFirebird({
      settings: udbSettings,
      appDataPath,
      env,
      firebirdModule,
    });

    if (udbSettings.configured) {
      // O IBExpert está configurado explicitamente para User Database: essa é a fonte oficial.
      return { ...udb, sourceType: 'udb' };
    }
    if (udb.supported && udb.databases.length > 0) {
      return { ...udb, sourceType: 'udb' };
    }
    if (stg.available && stg.supported && stg.databases.length > 0) {
      return { ...stg, sourceType: 'stg' };
    }
    if (udb.available) {
      return { ...udb, sourceType: 'udb' };
    }
  }

  if (stg.available) return { ...stg, sourceType: 'stg' };
  return { ...stg, sourceType: 'none' };
}

module.exports = { readIbexpertSource };
