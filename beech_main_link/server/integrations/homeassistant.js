import { request } from '../http.js';

const KEEP_ATTRS = [
  'brightness', 'current_temperature', 'temperature', 'target_temp_low', 'target_temp_high', 'hvac_action',
  'current_position', 'installed_version', 'latest_version', 'title', 'release_url', 'in_progress',
  'media_title', 'source', 'volume_level', 'battery_level',
];

export function createHomeAssistant(cfg) {
  const api = (path, opts = {}) =>
    request(`${cfg.url}/api${path}`, { headers: { authorization: `Bearer ${cfg.token}` }, insecure: cfg.insecure, ...opts });

  const hidden = (id) => cfg.hide.some((p) => (p.endsWith('*') ? id.startsWith(p.slice(0, -1)) : id === p));

  return {
    async info() {
      const c = await api('/config');
      return { version: c.version, name: c.location_name, state: c.state, safeMode: c.safe_mode };
    },
    async states() {
      const raw = await api('/states', { timeout: 15000 });
      return raw
        .filter((s) => !hidden(s.entity_id))
        .map((s) => {
          const a = s.attributes || {};
          const attrs = {};
          for (const k of KEEP_ATTRS) if (a[k] !== undefined) attrs[k] = a[k];
          return {
            id: s.entity_id,
            domain: s.entity_id.split('.')[0],
            name: a.friendly_name || s.entity_id,
            state: s.state,
            unit: a.unit_of_measurement || null,
            deviceClass: a.device_class || null,
            changed: s.last_changed,
            attrs,
          };
        });
    },
    /**
     * Device and room (area) for every unavailable entity and every battery sensor, via HA's template API:
     * { entity_id: { device, deviceId, area, deviceArea } }. area is the entity's room (or its device's, if the
     * entity has none of its own); deviceArea is the device's room.
     */
    async entityContext() {
      const template = [
        '{%- set ns = namespace(out=[]) -%}',
        "{%- for s in states if s.state == 'unavailable' or s.attributes.device_class == 'battery' -%}",
        '{%- set d = device_id(s.entity_id) -%}',
        "{%- set ns.out = ns.out + [[s.entity_id, ((device_attr(d, 'name_by_user') or device_attr(d, 'name') or '') if d else ''),",
        " (area_name(s.entity_id) or ''), ((area_name(d) or '') if d else ''), (d or '')]] -%}",
        '{%- endfor -%}',
        '{{ ns.out | tojson }}',
      ].join('');
      let rows = await api('/template', { method: 'POST', body: { template }, timeout: 15000 });
      if (typeof rows === 'string') rows = JSON.parse(rows);
      const map = {};
      for (const [id, device, area, deviceArea, deviceId] of Array.isArray(rows) ? rows : []) {
        if (id) map[id] = { device: device || null, deviceId: deviceId || null, area: area || null, deviceArea: deviceArea || null };
      }
      return map;
    },
  };
}
