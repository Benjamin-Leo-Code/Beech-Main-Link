import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOverview } from '../server/overview.js';

const ent = (id, name, state, deviceClass = null, unit = null) => ({ id, name, state, deviceClass, unit, domain: id.split('.')[0], attrs: {} });

test('a device under Batteries for having no battery isn’t listed again under Unavailable', async () => {
  const states = [
    ent('sensor.landing_battery', 'Landing sensor battery', 'unavailable', 'battery', '%'),
    ent('sensor.landing_temperature', 'Landing sensor temperature', 'unavailable', 'temperature', '°C'),
    ent('sensor.landing_humidity', 'Landing sensor humidity', 'unavailable', 'humidity', '%'),
    // (no device known: matched by its name instead)
    ent('sensor.porch_battery', 'Porch button battery', 'unavailable', 'battery', '%'),
    ent('sensor.porch_action', 'Porch button action', 'unavailable'),
    // (someone else's: still listed)
    ent('sensor.shed_temperature', 'Shed sensor temperature', 'unavailable', 'temperature', '°C'),
    // (a low battery, not a flat one: its device's unavailable things are still listed)
    ent('sensor.hall_battery', 'Hall motion battery', '9', 'battery', '%'),
    ent('binary_sensor.hall_motion', 'Hall motion occupancy', 'unavailable'),
  ];
  const ctx = {
    'sensor.landing_battery': { device: 'Landing sensor', area: 'Landing' },
    'sensor.landing_temperature': { device: 'Landing sensor', area: 'Landing' },
    'sensor.landing_humidity': { device: 'Landing sensor', area: 'Landing' },
    'sensor.shed_temperature': { device: 'Shed sensor', area: 'Shed' },
    'sensor.hall_battery': { device: 'Hall motion', area: 'Hall' },
    'binary_sensor.hall_motion': { device: 'Hall motion', area: 'Hall' },
  };
  const { attention } = await buildOverview({ c: { haStates: async () => states, haContext: async () => ctx }, config: {} });
  const of = (g) => attention.filter((a) => a.group === g).map((a) => a.title).sort();
  assert.deepEqual(of('battery'), ['Hall motion', 'Landing sensor', 'Porch button']);
  assert.deepEqual(of('unavailable'), ['Occupancy', 'Temperature']);
  assert.deepEqual(attention.filter((a) => a.group === 'unavailable').map((a) => a.device).sort(), ['Hall motion', 'Shed sensor']);
});
