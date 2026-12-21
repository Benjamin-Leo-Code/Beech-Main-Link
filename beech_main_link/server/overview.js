/**
 * Pulls a summary from every integration in parallel and turns anything
 * that needs a human into an "attention" item (the BeechHut overview's Needs attention box). One failing system never
 * blocks the rest – it becomes an attention item itself.
 */
const settle = async (fn) => {
  if (!fn) return { status: 'off' };
  try { return { status: 'ok', value: await fn() }; } catch (e) { return { status: 'error', error: e.message }; }
};

export async function buildOverview({ c, config }) {
  const [containers, system, array, vms, unraidNotes, haStates, unifi, links, haContext, inbox] = await Promise.all([
    settle(c.containers), settle(c.system), settle(c.array), settle(c.vms), settle(c.unraidNotifications),
    settle(c.haStates), settle(c.unifi), settle(c.links), settle(c.haContext), settle(c.inbox),
  ]);

  const attention = [];
  // group: shown behind the Batteries / Updates / Unavailable buttons rather than in the main list.
  // extra: device, room, entity (for an Install button), installing.
  const add = (level, source, title, detail, page, group = null, extra = {}) => attention.push({ level, source, title, detail, page, group, ...extra });

  for (const [name, r] of [['Unraid', system], ['Home Assistant', haStates], ['UniFi', unifi]]) {
    if (r.status === 'error') add('alert', name, `Can't reach ${name}`, r.error, null);
  }

  // Unraid
  if (array.status === 'ok') {
    const a = array.value;
    if (a.state && a.state !== 'STARTED') add('alert', 'Unraid', `Array is ${a.state.toLowerCase()}`, null, 'unraid');
    for (const d of [...a.parities, ...a.disks, ...a.caches]) {
      if (d.status && !/OK|NP$/.test(d.status)) add('alert', 'Unraid', `${d.name}: ${d.status.replace(/^DISK_/, '').toLowerCase()}`, null, 'unraid');
      if (d.errors > 0) add('warning', 'Unraid', `${d.name} has ${d.errors} read/write error${d.errors === 1 ? '' : 's'}`, null, 'unraid');
      if (d.temp !== null && d.temp >= 50) add('warning', 'Unraid', `${d.name} is running hot`, `${d.temp} °C`, 'unraid');
      if (d.fsSize && d.fsUsed / d.fsSize >= 0.9) add('info', 'Unraid', `${d.name} is ${Math.round((d.fsUsed / d.fsSize) * 100)}% full`, null, 'unraid');
    }
  }
  if (unraidNotes.status === 'ok' && (unraidNotes.value.alert || unraidNotes.value.warning)) {
    const n = unraidNotes.value;
    add(n.alert ? 'alert' : 'warning', 'Unraid', `${n.alert + n.warning} unread Unraid notification${n.alert + n.warning === 1 ? '' : 's'}`, null, 'unraid');
  }
  if (vms.status === 'ok') {
    const ha = vms.value.find((v) => v.name === config.homeassistant?.vmName || /home ?assistant|haos/i.test(v.name));
    if (ha && ha.state !== 'running') add('alert', 'Unraid', `${ha.name} VM is ${ha.state}`, null, 'unraid');
  }

  // Docker
  if (containers.status === 'ok') {
    const down = containers.value.filter((ct) => ct.state !== 'running' && ct.autoStart);
    for (const ct of down) add('warning', 'Containers', `${ct.name} is ${ct.state === 'exited' ? 'stopped' : ct.state}`, 'Set to autostart but not running', 'unraid');
    for (const ct of containers.value.filter((x) => ['restarting', 'dead'].includes(x.state))) {
      if (!ct.autoStart) add('warning', 'Containers', `${ct.name} is ${ct.state}`, null, 'unraid');
    }
  }

  // Home Assistant
  if (haStates.status === 'ok') {
    const s = haStates.value;
    // Device and room for batteries and unavailable entities. If the lookup fails, they're listed without.
    const ctx = haContext.status === 'ok' ? haContext.value : {};
    for (const u of s.filter((e) => e.domain === 'update' && e.state === 'on')) {
      add('info', 'Home Assistant', u.attrs.title || u.name.replace(/ update$/i, ''), `${u.attrs.installed_version} → ${u.attrs.latest_version}`, 'home', 'update',
        { entity: u.id, installing: Boolean(u.attrs.in_progress) });
    }
    // Low batteries: percentage sensors at or below the threshold, battery binary sensors reporting "low",
    // and any battery sensor that's unavailable (often a flat battery). Unavailable ones go last.
    const limit = config.homeassistant?.lowBattery ?? 20;
    const low = [
      ...s.filter((e) => e.deviceClass === 'battery' && e.unit === '%' && e.state !== '' && Number(e.state) <= limit)
        .map((e) => ({ e, level: Number(e.state), detail: `${e.state}%` })),
      ...s.filter((e) => e.domain === 'binary_sensor' && e.deviceClass === 'battery' && e.state === 'on')
        .map((e) => ({ e, level: -1, detail: 'Low' })),
      ...s.filter((e) => e.deviceClass === 'battery' && e.state === 'unavailable')
        .map((e) => ({ e, level: 1000, detail: 'Unavailable' })),
    ].sort((a, b) => a.level - b.level);
    for (const { e, detail } of low) add('warning', 'Home Assistant', e.name.replace(/ battery( level)?$/i, ''), detail, 'home', 'battery', { room: ctx[e.id]?.area || null });
    // Every unavailable entity (batteries are already under Batteries), with the device it belongs to.
    // If the device lookup fails, they're simply listed without devices.
    // (but not a device that's already under Batteries for having no battery: its other things are
    // unavailable because of that, so they'd only be listed twice)
    const flat = s.filter((e) => e.deviceClass === 'battery' && e.state === 'unavailable');
    const flatDevices = new Set(flat.map((e) => ctx[e.id]?.device).filter(Boolean).map((d) => d.toLowerCase()));
    const flatNames = flat.map((e) => e.name.replace(/ battery( level)?$/i, '').toLowerCase());
    const ofFlat = (e) => {
      const device = ctx[e.id]?.device;
      if (device) return flatDevices.has(device.toLowerCase());
      return flatNames.some((n) => e.name.toLowerCase().startsWith(`${n} `));
    };
    for (const e of s.filter((x) => x.state === 'unavailable' && x.deviceClass !== 'battery' && !ofFlat(x)).sort((a, b) => a.name.localeCompare(b.name))) {
      const device = ctx[e.id]?.device || null;
      // HA names entities "<device> <entity>"; inside a device group the device part is redundant.
      const short = device && e.name.toLowerCase().startsWith(`${device.toLowerCase()} `) ? e.name.slice(device.length + 1) : e.name;
      add('info', 'Home Assistant', short.charAt(0).toUpperCase() + short.slice(1), e.id, 'home', 'unavailable',
        { device, room: (device ? ctx[e.id]?.deviceArea : ctx[e.id]?.area) || null });
    }
  }

  // UniFi
  if (unifi.status === 'ok') {
    for (const d of unifi.value.devices.filter((x) => x.state !== 'ONLINE')) add(d.state === 'OFFLINE' ? 'alert' : 'warning', 'UniFi', `${d.name} is ${d.state.toLowerCase().replace(/_/g, ' ')}`, d.model, 'network');
    for (const d of unifi.value.devices.filter((x) => x.firmwareUpdatable)) add('info', 'UniFi', `${d.name} firmware`, d.firmware ? `Currently ${d.firmware}` : 'New firmware available', 'network', 'update');
  }

  // Links
  if (links.status === 'ok') {
    for (const l of links.value.flatMap((g) => g.items)) if (l.health && !l.health.up) add('warning', 'Links', `${l.name} isn't responding`, l.health.error || `HTTP ${l.health.status}`, null);
  }

  // The Inbox
  if (inbox.status === 'ok' && inbox.value > 0) add('info', 'Inbox', `${inbox.value} document${inbox.value === 1 ? '' : 's'} waiting in the Inbox`, null, 'inbox');

  const order = { alert: 0, warning: 1, info: 2 };
  attention.sort((a, b) => order[a.level] - order[b.level]);

  return { attention };
}
