import Fastify from 'fastify';
import fs from 'node:fs/promises';
import { loadConfig, HA_CONFIG_DIR } from './config.js';
import { cached, HttpError } from './http.js';
import { createUnraid } from './integrations/unraid.js';
import { createHomeAssistant } from './integrations/homeassistant.js';
import { createUnifi } from './integrations/unifi.js';
import { createLinks } from './integrations/links.js';
import { createPhotos, createDemoPhotos } from './integrations/photos.js';
import { createInbox } from './integrations/inbox.js';
import { createNationalTrust } from './integrations/national-trust.js';
import { demo, demoLinks } from './demo.js';
import { buildOverview } from './overview.js';
import { createStore } from './store.js';
import { importOld, lastImport } from './import.js';
import { movePersonaToTopos } from './move-topos.js';

const config = loadConfig();
const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'warn' } });

// ── Integrations ────────────────────────────────────────────────────────────
const i = config.demo
  ? { ...demo, links: config.links.length ? createLinks(config.links) : demoLinkStore() }
  : {
      unraid: config.unraid?.apiKey ? createUnraid(config.unraid) : null,
      homeassistant: config.homeassistant ? createHomeAssistant(config.homeassistant) : null,
      unifi: config.unifi?.apiKey ? createUnifi(config.unifi) : null,
      links: createLinks(config.links),
    };
// ── The data folder ─────────────────────────────────────────────────────────
// One private folder for the sites' data (README, "The data folder"): their files, the photo
// frame's photos (photos/). On the first start, the data copied in from
// where it used to be.
if (!config.dataDir) throw new Error('The data folder must be inside Home Assistant’s config folder, and not in www: check the Data folder setting');
const store = createStore(config.dataDir);
if (config.demo) await fs.rm(config.dataDir, { recursive: true, force: true });
await fs.mkdir(`${config.dataDir}/photos`, { recursive: true });
let imported = await lastImport(config.dataDir);
if (!imported && !config.demo) {
  try { imported = await importOld(HA_CONFIG_DIR, config.dataDir); console.log(`Copied ${imported.copied.length} file(s) into ${config.dataDir}`); } catch (e) { console.log(`Couldn’t copy the old data in: ${e.message}`); }
}
// (Persona's location history and National Trust map, now Topos's: moved to topos/, once)
try { const m = await movePersonaToTopos(config.dataDir); if (m.moved.length) console.log(`Moved ${m.moved.join(', ')}`); if (m.left.length) console.log(`Left ${m.left.join(', ')}: already in topos/`); } catch (e) { console.log(`Couldn’t move persona/ to topos/: ${e.message}`); }
const photos = config.demo ? createDemoPhotos(config.photoFrame.aspect) : createPhotos(`${config.dataDir}/photos`);
// The BeechHut Inbox (off in demo mode: the dashboard's own demo has one)
const inbox = config.demo ? null : createInbox({ ...config.inbox, dataDir: config.dataDir });
// Topos's National Trust map (in demo mode, the map as it was, with nothing fetched)
const nationalTrust = createNationalTrust({ dataDir: config.dataDir, ...(config.nationalTrust?.feed ? { feed: config.nationalTrust.feed } : {}),
  ...(config.demo ? { fetchImpl: async () => { throw new Error('not fetched in demo mode'); } } : {}) });
function demoLinkStore() {
  const store = createLinks(demoLinks.map((g) => ({ ...g, items: g.items.map((l) => ({ ...l, check: false })) })));
  return {
    async list() {
      const groups = await store.list();
      for (const l of groups.flatMap((g) => g.items)) {
        l.health = l.name.startsWith('Router') ? { up: false, status: 0, ms: null, error: 'ETIMEDOUT' } : { up: true, status: 200, ms: 4 + Math.round(Math.random() * 30) };
      }
      return groups;
    },
  };
}

// Short caches keep things snappy with several devices open, without going stale.
const c = {
  containers: i.unraid && cached(3000, () => i.unraid.containers()),
  system: i.unraid && cached(5000, () => i.unraid.system()),
  array: i.unraid && cached(15000, () => i.unraid.array()),
  vms: i.unraid && cached(3000, () => i.unraid.vms()),
  unraidNotifications: i.unraid && cached(30000, () => i.unraid.notifications()),
  haInfo: i.homeassistant && cached(60000, () => i.homeassistant.info()),
  haStates: i.homeassistant && cached(2000, () => i.homeassistant.states()),
  haContext: i.homeassistant && cached(60000, () => i.homeassistant.entityContext()),
  unifi: i.unifi && cached(10000, () => i.unifi.summary()),
  links: cached(30000, () => i.links.list()),
  // (the Inbox keeps its own list for 20 seconds)
  inbox: inbox && (inbox.setup.gmail || inbox.setup.scans) ? () => inbox.count() : null,
};

const need = (fn, name) => {
  if (!fn) throw Object.assign(new Error(`${name} isn't set up – add it on the add-on's Configuration tab`), { statusCode: 503 });
  return fn;
};

// ── Access control ──────────────────────────────────────────────────────────
// BeechHut has no screens of its own any more: Beech Cottage's dashboard (its hut.html) asks it,
// through Home Assistant's ingress, which has already signed the user in (administrators only).
// So, as an add-on, refuse anything that didn't come via the Supervisor's ingress proxy.
const INGRESS_PROXY = '172.30.32.2';
if (config.addon) {
  app.addHook('onRequest', async (req, reply) => {
    const ip = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    if (ip !== INGRESS_PROXY && ip !== '127.0.0.1') return reply.code(403).send({ error: 'BeechHut is reached through Home Assistant: open it from Beech Cottage’s dashboard' });
  });
}

app.setErrorHandler((err, _req, reply) => {
  // Our own errors (and Fastify's) carry statusCode. Anything from an upstream system is a 502/504.
  const status = err.statusCode ?? (err instanceof HttpError ? (err.status === 504 ? 504 : 502) : 500);
  if (status >= 500) app.log.warn(err);
  reply.code(status).send({ error: err.message || 'Something went wrong' });
});

// ── API ─────────────────────────────────────────────────────────────────────
app.get('/api/meta', async () => ({
  integrations: { unraid: Boolean(i.unraid), homeassistant: Boolean(i.homeassistant), unifi: Boolean(i.unifi) },
  inbox: inbox ? inbox.setup : null,
  webUrls: {
    unraid: config.unraid?.webUrl || (config.demo ? 'http://192.168.1.10' : null),
    unifi: config.unifi?.webUrl || (config.demo ? 'https://192.168.1.1' : null),
  },
  haVmName: config.homeassistant?.vmName || 'Home Assistant',
  // (the dashboard's Home page reads Home Assistant itself, leaving these out)
  hiddenEntities: config.homeassistant?.hide || [],
  photoFrame: { aspect: config.photoFrame.aspect },
}));

app.get('/api/overview', async () => buildOverview({ c, config }));

// Photos (the photo frame's, and the National Trust map's badges and stamps) arrive as JPEG bodies.
app.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: 25 * 1024 * 1024 }, (_req, body, done) => done(null, body));
app.addContentTypeParser('image/png', { parseAs: 'buffer', bodyLimit: 25 * 1024 * 1024 }, (_req, body, done) => done(null, body));
// Topos's National Trust map: synced with its feed as it's opened (?sync), its badges' photos,
// taking places off the map, and its links with the places in the location history.
app.get('/api/national-trust', async (req) => {
  const synced = 'sync' in (req.query || {}) ? await nationalTrust.sync() : null;
  return { ...(await nationalTrust.list()), synced };
});
app.get('/api/national-trust/:id/photo', async (req, reply) => {
  const p = await nationalTrust.photo(req.params.id);
  return reply.header('cache-control', 'private, max-age=86400').type(p.type).send(p.body);
});
app.post('/api/national-trust/:id/hide', async (req) => nationalTrust.hide(req.params.id, req.body?.hidden !== false));
app.post('/api/national-trust/:id/no-badge', async (req) => nationalTrust.setNoBadge(req.params.id, req.body?.on !== false));
app.post('/api/national-trust/:id/link', async (req) => nationalTrust.link(req.params.id, req.body));
app.post('/api/national-trust/:id/unlink', async (req) => nationalTrust.unlink(req.params.id, String(req.body?.key || '')));
app.post('/api/national-trust/:id/turn-down', async (req) => nationalTrust.turnDown(req.params.id, String(req.body?.key || '')));
app.post('/api/national-trust/:id/plan', async (req) => nationalTrust.plan(req.params.id, req.body));
app.post('/api/national-trust/:id/unplan', async (req) => nationalTrust.unplan(req.params.id, String(req.body?.key || '')));
// (custom places, and the badge and stamp photos uploaded: JPEGs, made smaller on the page)
const ntPhoto = { bodyLimit: 25 * 1024 * 1024 };
app.post('/api/national-trust/custom', async (req) => nationalTrust.addCustom(req.body));
app.post('/api/national-trust/:id/edit', async (req) => nationalTrust.editCustom(req.params.id, req.body));
app.post('/api/national-trust/:id/delete', async (req) => nationalTrust.deleteCustom(req.params.id));
app.post('/api/national-trust/:id/badge', ntPhoto, async (req) => nationalTrust.setBadge(req.params.id, req.body));
app.delete('/api/national-trust/:id/badge', async (req) => nationalTrust.removeBadge(req.params.id));
app.post('/api/national-trust/:id/stamps', ntPhoto, async (req) => nationalTrust.addStamp(req.params.id, req.body));
app.get('/api/national-trust/:id/stamps/:name', async (req, reply) => {
  const p = await nationalTrust.stamp(req.params.id, req.params.name);
  return reply.header('cache-control', 'private, max-age=31536000, immutable').type(p.type).send(p.body);
});
app.delete('/api/national-trust/:id/stamps/:name', async (req) => nationalTrust.removeStamp(req.params.id, req.params.name));

// Unraid: containers, system, array, VMs
app.get('/api/containers', async () => need(c.containers, 'Unraid')());
app.post('/api/containers/:id/:action', async (req) => {
  const r = await need(i.unraid, 'Unraid').containerAction(req.params.id, req.params.action);
  c.containers.invalidate();
  return r;
});
app.get('/api/unraid/system', async () => need(c.system, 'Unraid')());
app.get('/api/unraid/array', async () => need(c.array, 'Unraid')());
app.get('/api/unraid/vms', async () => need(c.vms, 'Unraid')());
app.get('/api/unraid/notifications', async () => need(c.unraidNotifications, 'Unraid')());
app.post('/api/unraid/vms/:id/:action', async (req) => {
  const r = await need(i.unraid, 'Unraid').vmAction(req.params.id, req.params.action);
  c.vms.invalidate();
  return r;
});

// Home Assistant: only for the overview here. The dashboard's Home page, its Install buttons and
// its search use the dashboard's own connection to Home Assistant.

// UniFi
app.get('/api/unifi', async () => need(c.unifi, 'UniFi')());
app.post('/api/unifi/devices/:id/restart', async (req) => need(i.unifi, 'UniFi').restartDevice(req.params.id));

// Links
app.get('/api/links', async () => c.links());

// The Inbox: documents from the Gmail label and the scans folder, to Paperless (PDFs only)
const inboxOn = () => need(inbox, 'The Inbox');
app.get('/api/inbox', async () => ({ setup: inboxOn().setup, ...(await inbox.list()) }));
app.post('/api/inbox/refresh', async () => { inboxOn().refresh(); return { ok: true }; });
app.get('/api/inbox/task/:task', async (req) => inboxOn().task(req.params.task));
app.get('/api/inbox/:id/preview', async (req) => inboxOn().preview(req.params.id));
app.get('/api/inbox/:id/original/:part', async (req, reply) => {
  const f = await inboxOn().original(req.params.id, req.params.part);
  return reply.header('cache-control', 'no-store').type(f.type).send(f.body);
});
app.get('/api/inbox/:id/pdf/:part', async (req, reply) => reply.header('cache-control', 'no-store').type('application/pdf').send(await inboxOn().pdf(req.params.id, req.params.part)));
app.post('/api/inbox/:id/make-pdf', async (req) => inboxOn().makePdf(req.params.id, req.body?.part, { fit: Boolean(req.body?.fit) }));
app.post('/api/inbox/:id/upload', async (req) => inboxOn().upload(req.params.id, req.body?.part));
app.post('/api/inbox/:id/dismiss', async (req) => inboxOn().dismiss(req.params.id, req.body?.part || null));

// ── Files: the general file store ───────────────────────────────────────────
// GET /api/files/<path> its contents · GET /api/list/<folder> (or /api/list) what's in it ·
// PUT /api/files/<path> the whole file, replaced (the body as it is) · POST /api/files/<path> text
// added to the end · DELETE /api/files/<path>. Paths are inside the data folder, nothing hidden.
const MAX = 25 * 1024 * 1024;
app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX }, (_req, body, done) => done(null, body));
const bodyOf = (b) => (Buffer.isBuffer(b) ? b : typeof b === 'string' ? Buffer.from(b) : b === undefined || b === null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(b)));
app.get('/api/files/*', async (req, reply) => {
  const f = await store.read(req.params['*']);
  return reply.header('cache-control', 'no-store').type(f.type).send(f.body);
});
app.get('/api/list', async () => store.list(''));
app.get('/api/list/*', async (req) => store.list(req.params['*']));
app.put('/api/files/*', { bodyLimit: MAX }, async (req) => store.write(req.params['*'], bodyOf(req.body)));
app.post('/api/files/*', { bodyLimit: MAX }, async (req) => store.append(req.params['*'], bodyOf(req.body).toString('utf8')));
app.delete('/api/files/*', async (req) => store.remove(req.params['*']));
// The old data copied in again (only what's missing; the add-on's own page's Copy again).
app.post('/api/import', async () => (imported = await importOld(HA_CONFIG_DIR, config.dataDir)));

// Photo frame. Photos arrive already cropped (by Beech Cottage's Photos page), as JPEG bodies.
app.get('/api/photos', async () => need(photos, 'The photo frame').list());
app.post('/api/photos', { bodyLimit: 25 * 1024 * 1024 }, async (req) => {
  if (!Buffer.isBuffer(req.body)) throw Object.assign(new Error('Send the photo as image/jpeg'), { statusCode: 415 });
  return { name: await need(photos, 'The photo frame').add(req.body) };
});
app.delete('/api/photos/:name', async (req) => {
  await need(photos, 'The photo frame').remove(req.params.name);
  return { ok: true };
});
app.get('/api/photos/:name', async (req, reply) => {
  const p = await need(photos, 'The photo frame').read(req.params.name);
  // Names are unique and never reused, so the browser can keep them.
  return reply.header('cache-control', 'private, max-age=31536000, immutable').type(p.type).send(p.body);
});

// ── Its own page ────────────────────────────────────────────────────────────
// (Home Assistant's sidebar, or the Info tab's Open web UI): where the data folder is, and what
// the first start copied into it, with the old copies to delete once checked.
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
app.get('/', async (_req, reply) => {
  const r = imported;
  const list = (items, fn) => (items.length ? `<ul>${items.map((x) => `<li>${fn(x)}</li>`).join('')}</ul>` : '<p class="muted">None.</p>');
  const copied = r ? r.copied : [];
  const old = [...new Set(copied.map((c) => c.from).filter((f) => f.startsWith('/config/www/')))];
  return reply.type('text/html').header('cache-control', 'no-store').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Beech Main Link</title>
<style>body{margin:0;background:#e7e2d6;color:#2c2d2a;font:17px/1.45 Baskerville,Georgia,serif;padding:24px}main{max-width:760px;margin:0 auto}h1{color:#4a5c52;font-weight:600;margin:0 0 4px}h2{font-size:19px;margin:22px 0 6px}.muted{color:#6c6d64}code{font-size:15px}li{margin:2px 0}button{font:inherit;min-height:44px;padding:0 16px;border:1px solid #4a5c52;border-radius:2px;background:#4a5c52;color:#f7f4ec;cursor:pointer}.box{background:#f7f4ec;border:1px solid rgba(44,45,42,.45);border-radius:2px;padding:4px 18px 14px;margin-top:16px}@media(prefers-color-scheme:dark){body{background:#1d2421;color:#ece6d6}h1{color:#9db8a6}.muted{color:#a9ad9f}.box{background:#26302b;border-color:rgba(236,230,214,.4)}}</style>
<main><h1>Beech Main Link</h1><p class="muted">The work behind Beech Cottage's BeechHut pages, and the private data folder for Beech Cottage and Worksite. It has no other pages: they're the sites'.</p>
<div class="box"><h2>The data folder</h2><p><code>${esc(config.demo ? '(demo: a folder of its own, started afresh)' : `/config/${config.dataDir.slice(HA_CONFIG_DIR.length + 1)}`)}</code>. Only administrators can reach it, through Home Assistant; it's in Home Assistant's backups.</p></div>
<div class="box"><h2>Copied in from the old places${r ? ` <span class="muted">(${esc(new Date(r.at).toLocaleString('en-GB'))})</span>` : ''}</h2>
${r ? `${list(copied, (c) => `<code>${esc(c.from)}</code> → <code>${esc(c.to)}</code>`)}
<h2>Already there (left alone)</h2>${list(r.already, (x) => `<code>${esc(x)}</code>`)}
<h2>Not found</h2>${list(r.missing, (x) => `<code>${esc(x)}</code>`)}
${old.length ? `<h2>To delete once you've checked the sites</h2><p>These copies in <code>www</code> can be read by anyone who can reach Home Assistant, without signing in:</p>${list(old, (x) => `<code>${esc(x)}</code>`)}` : ''}` : '<p class="muted">Nothing has been copied yet.</p>'}
<p><button type="button" id="again">Copy again</button> <span class="muted">(only what isn't in the data folder yet)</span></p></div></main>
<script>document.getElementById('again').onclick=async(e)=>{e.target.disabled=true;await fetch('api/import',{method:'POST'});location.reload();};</script>`);
});
app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'Not found' }));

await app.listen({ host: '0.0.0.0', port: config.port });
console.log(`Beech Main Link listening on :${config.port}${config.demo ? ' (demo mode)' : ''}${config.addon ? ' (Home Assistant add-on)' : ''}`);
