/**
 * Topos's National Trust map (Beech Cottage's topos.html): the places with a badge to collect, from a Google My Maps map
 * (its KML feed: the "network link" in the KML file it's shared as), kept in the data folder's
 * topos/national-trust/.
 *
 *  - Synced each time the map's opened (sync()): the feed read here (a web page can't read it
 *    itself: Google doesn't let other sites' pages), and its places added. Only ever added to: a
 *    place gone from the feed is kept, marked `gone` (when it went), and comes back if it's in the
 *    feed again. A place taken off the map (hide()) is `hidden`, and stays so.
 *  - The badges' photos downloaded (all of them, a few at a time, after each sync; ones not got
 *    yet tried again next time), kept in photos/, and served from here: the page never fetches
 *    from Google.
 *  - Links between a place and the places in Topos's location history (where he's been) are
 *    kept here too (links.json): a place's links, and the suggestions turned down; and the visits
 *    planned there (from the family calendar's events, added on the page).
 *
 *  - Custom places (`custom`: ones not on Google's map, added on the page) are kept with the rest,
 *    and never marked gone by a sync; they can be changed and deleted.
 *  - Each place has at most one badge photo: the map's (downloaded), or, where the map has none,
 *    one uploaded (`ownBadge`). And any number of stamp photos, uploaded, in stamps/<its id>/.
 *
 * Until the first sync, the places are the map's as they were when this was written
 * (national-trust-seed.json), so the map works even before the feed's been reached.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const FEED = 'https://www.google.com/maps/d/kml?forcekml=1&mid=1jZF6hj0i1-UpBYu-c1ZQPYu1nRLT_oQ';
const err = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

/* ---------- The feed ---------- */

const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i')); return m ? decode(m[1]).trim() : ''; };
/** A place's id: its name, plain (so the same place keeps it, whatever the feed does). */
export const idOf = (name) => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const YOUTUBE = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/;

/** The places in a My Maps KML: [{ id, name, lat, lon, photo, video, about }]. */
export function parseKml(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text).matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi)) {
    const pm = m[1];
    const name = tag(pm, 'name').replace(/\s+/g, ' ');
    const coords = tag(pm, 'coordinates').split(/\s+/)[0]?.split(',').map(Number);
    if (!name || !coords || coords.length < 2 || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) continue;
    const description = tag(pm, 'description');
    // (its pictures and videos: My Maps puts them in gx_media_links, space apart; older maps, in the description)
    const media = (pm.match(/<Data\s+name="gx_media_links"[^>]*>\s*<value>([\s\S]*?)<\/value>/i)?.[1] || '');
    const links = [...decode(media).split(/\s+/), ...[...description.matchAll(/(?:src|href)="([^"]+)"/g)].map((x) => x[1])].filter((u) => /^https?:\/\//.test(u));
    const video = links.map((u) => u.match(YOUTUBE)?.[1]).find(Boolean) || null;
    const photo = links.find((u) => !YOUTUBE.test(u) && (/usercontent\.google\.com|googleusercontent\.com|\.(jpe?g|png|webp|gif)(\?|$)/i.test(u))) || null;
    const about = description.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim() || null;
    let id = idOf(name);
    for (let n = 2; seen.has(id); n += 1) id = `${idOf(name)}-${n}`; // (two of one name: both kept)
    seen.add(id);
    out.push({ id, name, lat: coords[1], lon: coords[0], photo, video, about });
  }
  return out;
}

/**
 * The feed's places added to the ones kept (`now`: when): new ones added, ones gone from the
 * feed marked gone (kept), ones back unmarked; a place's details (where it is, its photo) as the
 * feed has them now. Returns { places, added, gone, back }.
 */
export function merge(kept, feed, now = new Date().toISOString()) {
  const places = { ...kept };
  const added = [];
  const gone = [];
  const back = [];
  const inFeed = new Set();
  for (const f of feed) {
    inFeed.add(f.id);
    const had = places[f.id];
    if (!had) { places[f.id] = { ...f, added: now, gone: null, hidden: false }; added.push(f.id); continue; }
    if (had.gone) back.push(f.id);
    places[f.id] = { ...had, name: f.name, lat: f.lat, lon: f.lon, photo: f.photo || had.photo || null, video: f.video || had.video || null, about: f.about || had.about || null, gone: null };
  }
  for (const [id, p] of Object.entries(places)) {
    if (!inFeed.has(id) && !p.gone && !p.custom) { places[id] = { ...p, gone: now }; gone.push(id); }
  }
  return { places, added, gone, back };
}

// A photo address asked for at a sensible size (the map asks for them enormous: s16383).
export const photoUrl = (u) => (u ? u.replace(/([?&]fife=)s\d+/, '$1s1000') : u);

/* ---------- Kept in the data folder ---------- */

export function createNationalTrust({ dataDir, feed = FEED, fetchImpl = fetch, now = () => new Date() }) {
  const dir = path.join(dataDir, 'topos', 'national-trust');
  const photoDir = path.join(dir, 'photos');
  const placesFile = path.join(dir, 'places.json');
  const linksFile = path.join(dir, 'links.json');
  const stampDir = path.join(dir, 'stamps');
  let state = null; // { syncedAt, places: { id: place } }
  let links = null; // { links: { id: [ref] }, turnedDown: [[id, key]] }
  let syncing = null;
  let fetching = null; // (the photos being downloaded)
  let lastError = null;

  const readJson = async (f, fallback) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
  const writeJson = async (f, data) => {
    await fs.mkdir(path.dirname(f), { recursive: true });
    const tmp = `${f}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(data, null, 1)}\n`);
    await fs.rename(tmp, f);
  };
  async function load() {
    if (!state) {
      state = await readJson(placesFile, null);
      if (!state) {
        // (before the first sync: the map as it was, none of it marked new)
        const seed = require('./national-trust-seed.json');
        const at = now().toISOString();
        state = { syncedAt: null, seeded: at, places: merge({}, seed.map((p) => ({ ...p, id: idOf(p.name), about: null })), at).places };
        for (const p of Object.values(state.places)) p.added = null;
      }
    }
    if (!links) links = await readJson(linksFile, { links: {}, turnedDown: [] });
    links.planned ||= [];
    return state;
  }
  const save = () => writeJson(placesFile, state);
  const saveLinks = () => writeJson(linksFile, links);

  // A place's photo, as kept: its file (by its id, and which address it came from).
  async function photoFile(id) {
    const names = await fs.readdir(photoDir).catch(() => []);
    return names.find((n) => n.startsWith(`${id}.`)) || null;
  }
  // Every photo not got yet (or whose address has changed), downloaded, four at a time.
  function fetchPhotos() {
    if (fetching) return fetching;
    fetching = (async () => {
      await fs.mkdir(photoDir, { recursive: true });
      const names = new Set(await fs.readdir(photoDir).catch(() => []));
      const want = Object.values(state.places).filter((p) => p.photo && !p.hidden && !p.ownBadge && (p.photoFrom !== p.photo || ![...names].some((n) => n.startsWith(`${p.id}.`))));
      let i = 0;
      let changed = false;
      await Promise.all(Array.from({ length: Math.min(4, want.length) }, async () => {
        while (i < want.length) {
          const p = want[i++];
          try {
            const res = await fetchImpl(photoUrl(p.photo), { signal: AbortSignal.timeout(30000) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const type = (res.headers.get('content-type') || '').split(';')[0];
            const ext = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[type] || 'jpg';
            const bytes = Buffer.from(await res.arrayBuffer());
            for (const n of names) if (n.startsWith(`${p.id}.`)) await fs.rm(path.join(photoDir, n), { force: true });
            await fs.writeFile(path.join(photoDir, `${p.id}.${ext}`), bytes);
            state.places[p.id] = { ...state.places[p.id], photoFrom: p.photo, photoError: null };
          } catch (e) {
            state.places[p.id] = { ...state.places[p.id], photoError: e.message };
          }
          changed = true;
        }
      }));
      if (changed) await save();
    })().finally(() => { fetching = null; });
    return fetching;
  }

  /** The feed read and its places added (see merge). A feed that can't be read, or has none,
   * changes nothing: the error's said, and the places are as they were. */
  async function sync() {
    await load();
    if (syncing) return syncing;
    syncing = (async () => {
      try {
        const res = await fetchImpl(feed, { signal: AbortSignal.timeout(30000), headers: { accept: 'application/vnd.google-earth.kml+xml, application/xml, text/xml, */*' } });
        if (!res.ok) throw new Error(`the map's feed said HTTP ${res.status}`);
        const got = parseKml(await res.text());
        if (!got.length) throw new Error('the map’s feed had no places in it');
        const at = now().toISOString();
        const r = merge(state.places, got, at);
        state = { ...state, syncedAt: at, places: r.places };
        await save();
        lastError = null;
        return { added: r.added, gone: r.gone, back: r.back };
      } catch (e) {
        lastError = e.name === 'TimeoutError' ? 'the map’s feed took too long' : e.message;
        return { error: lastError };
      } finally {
        fetchPhotos().catch(() => {}); // (in the background: the page asks again for them)
      }
    })().finally(() => { syncing = null; });
    return syncing;
  }

  async function list() {
    await load();
    const names = new Set(await fs.readdir(photoDir).catch(() => []));
    const has = (id) => [...names].some((n) => n.startsWith(`${id}.`));
    const stamps = {};
    for (const id of await fs.readdir(stampDir).catch(() => [])) stamps[id] = (await fs.readdir(path.join(stampDir, id)).catch(() => [])).filter((n) => /\.(jpe?g|png|webp)$/i.test(n)).sort();
    const places = Object.values(state.places).map(({ photoFrom, ...p }) => ({ ...p, hasPhoto: has(p.id), stamps: stamps[p.id] || [] }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
    const waiting = places.filter((p) => p.photo && !p.hidden && !p.hasPhoto && !p.photoError).length;
    return { syncedAt: state.syncedAt, error: lastError, places, photosWaiting: fetching ? waiting : 0, links: links.links, turnedDown: links.turnedDown, planned: links.planned };
  }

  const placeOf = (id) => { const p = state.places[id]; if (!p) throw err('That place isn’t on the map', 404); return p; };
  async function hide(id, hidden = true) {
    await load();
    state.places[id] = { ...placeOf(id), hidden: Boolean(hidden) };
    await save();
    return { ok: true };
  }
  // Visited, but no badge got (out of stock, say): `noBadge`, kept with the place.
  async function setNoBadge(id, on) {
    await load();
    state.places[id] = { ...placeOf(id), noBadge: Boolean(on) };
    await save();
    return { ok: true };
  }
  async function photo(id) {
    await load();
    placeOf(id);
    const f = await photoFile(id);
    if (!f) throw err('Its photo hasn’t been downloaded yet', 404);
    const type = { png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[f.split('.').pop()] || 'image/jpeg';
    return { type, body: await fs.readFile(path.join(photoDir, f)) };
  }
  // A link: the place in the location history (its key, as topos-location.js makes it, and its name, town and
  // where it is, to find it again if its key changes with a fix).
  const cleanRef = (r) => ({ key: String(r?.key || ''), name: String(r?.name || ''), town: r?.town ? String(r.town) : null, lat: Number(r?.lat) || null, lon: Number(r?.lon) || null });
  async function link(id, ref) {
    await load();
    placeOf(id);
    const r = cleanRef(ref);
    if (!r.key) throw err('Which place in the location history?');
    // (a place in the history goes with one National Trust place: moved, if it was another's)
    for (const k of Object.keys(links.links)) links.links[k] = links.links[k].filter((x) => x.key !== r.key);
    links.links[id] = [...(links.links[id] || []), { ...r, at: now().toISOString() }];
    for (const k of Object.keys(links.links)) if (!links.links[k].length) delete links.links[k];
    links.turnedDown = links.turnedDown.filter(([i, k]) => !(i === id && k === r.key));
    await saveLinks();
    return { ok: true };
  }
  async function unlink(id, key) {
    await load();
    links.links[id] = (links.links[id] || []).filter((x) => x.key !== key);
    if (!links.links[id].length) delete links.links[id];
    await saveLinks();
    return { ok: true };
  }
  async function turnDown(id, key) {
    await load();
    if (!links.turnedDown.some(([i, k]) => i === id && k === key)) links.turnedDown.push([id, String(key)]);
    await saveLinks();
    return { ok: true };
  }

  // A visit planned (a calendar event, added): its event's key (its uid and start: a repeating
  // event's each time is its own), title, where, and when. One event goes with one place.
  async function plan(id, ev) {
    await load();
    placeOf(id);
    const key = String(ev?.key || '');
    if (!key || !ev?.start) throw err('Which event?');
    links.planned = links.planned.filter((x) => x.key !== key);
    links.planned.push({ id, key, title: String(ev.title || ''), location: ev.location ? String(ev.location) : null, start: String(ev.start), end: ev.end ? String(ev.end) : null, allDay: Boolean(ev.allDay), at: now().toISOString() });
    links.turnedDown = links.turnedDown.filter(([i, k]) => !(i === id && k === key));
    await saveLinks();
    return { ok: true };
  }
  async function unplan(id, key) {
    await load();
    links.planned = links.planned.filter((x) => !(x.id === id && x.key === key));
    await saveLinks();
    return { ok: true };
  }

  /* ---------- Custom places, badges and stamps ---------- */

  const text = (v, max = 2000) => (v == null ? '' : String(v).trim().slice(0, max));
  const where = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  // A place not on Google's map: its name, where it is, and notes. (`link`: a place in the
  // location history it goes with, linked at once.)
  async function addCustom(body) {
    await load();
    const name = text(body?.name, 200);
    const lat = where(body?.lat);
    const lon = where(body?.lon);
    if (!name) throw err('Give it a name');
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw err('Where is it?');
    let id = `custom-${idOf(name) || 'place'}`;
    for (let n = 2; state.places[id]; n += 1) id = `custom-${idOf(name) || 'place'}-${n}`;
    state.places[id] = { id, name, lat, lon, photo: null, video: null, about: text(body?.about) || null, custom: true, added: now().toISOString(), gone: null, hidden: false };
    await save();
    if (body?.link?.key) await link(id, body.link);
    return { ok: true, id };
  }
  const customOf = (id) => { const p = placeOf(id); if (!p.custom) throw err('Only a place added here can be changed', 400); return p; };
  async function editCustom(id, body) {
    await load();
    const p = customOf(id);
    const name = body?.name !== undefined ? text(body.name, 200) : p.name;
    if (!name) throw err('Give it a name');
    const lat = body?.lat !== undefined ? where(body.lat) : p.lat;
    const lon = body?.lon !== undefined ? where(body.lon) : p.lon;
    if (lat === null || lon === null) throw err('Where is it?');
    state.places[id] = { ...p, name, lat, lon, about: body?.about !== undefined ? text(body.about) || null : p.about };
    await save();
    return { ok: true };
  }
  // A custom place deleted: and its badge, stamps, links and planned visits.
  async function deleteCustom(id) {
    await load();
    customOf(id);
    delete state.places[id];
    await save();
    const f = await photoFile(id);
    if (f) await fs.rm(path.join(photoDir, f), { force: true });
    await fs.rm(path.join(stampDir, id), { recursive: true, force: true });
    delete links.links[id];
    links.planned = links.planned.filter((x) => x.id !== id);
    links.turnedDown = links.turnedDown.filter(([i]) => i !== id);
    await saveLinks();
    return { ok: true };
  }
  const isJpeg = (b) => Buffer.isBuffer(b) && b.length > 3 && b[0] === 0xff && b[1] === 0xd8;
  const isPng = (b) => Buffer.isBuffer(b) && b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  // Its badge, uploaded (one: in place of any it had), where the map has none of its own.
  async function setBadge(id, body) {
    await load();
    const p = placeOf(id);
    if (p.photo && !p.ownBadge) throw err('It has the map’s badge photo', 409);
    // (a PNG kept as one, so a badge cut out keeps its see-through background)
    if (!isJpeg(body) && !isPng(body)) throw err('Send the photo as a JPEG or PNG', 415);
    await fs.mkdir(photoDir, { recursive: true });
    const f = await photoFile(id);
    if (f) await fs.rm(path.join(photoDir, f), { force: true });
    await fs.writeFile(path.join(photoDir, `${id}.${isPng(body) ? 'png' : 'jpg'}`), body);
    state.places[id] = { ...p, ownBadge: true, badgeAt: now().toISOString() };
    await save();
    return { ok: true };
  }
  async function removeBadge(id) {
    await load();
    const p = placeOf(id);
    if (!p.ownBadge) throw err('Only a badge photo uploaded here can be removed', 409);
    const f = await photoFile(id);
    if (f) await fs.rm(path.join(photoDir, f), { force: true });
    state.places[id] = { ...p, ownBadge: false };
    await save();
    return { ok: true };
  }
  // Its stamps: as many photos as it has, each named when it came.
  const stampName = (n) => { if (!/^[a-z0-9-]+\.jpg$/.test(String(n))) throw err('No such stamp', 404); return n; };
  async function addStamp(id, body) {
    await load();
    placeOf(id);
    if (!isJpeg(body)) throw err('Send the photo as a JPEG', 415);
    const d = path.join(stampDir, id);
    await fs.mkdir(d, { recursive: true });
    const name = `${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}.jpg`;
    await fs.writeFile(path.join(d, name), body);
    return { ok: true, name };
  }
  async function stamp(id, name) {
    await load();
    placeOf(id);
    try { return { type: 'image/jpeg', body: await fs.readFile(path.join(stampDir, id, stampName(name))) }; } catch (e) { if (e.statusCode) throw e; throw err('No such stamp', 404); }
  }
  async function removeStamp(id, name) {
    await load();
    placeOf(id);
    await fs.rm(path.join(stampDir, id, stampName(name)), { force: true });
    return { ok: true };
  }

  return { sync, list, hide, setNoBadge, photo, link, unlink, turnDown, plan, unplan, addCustom, editCustom, deleteCustom, setBadge, removeBadge, addStamp, stamp, removeStamp, photosDone: () => fetching || Promise.resolve() };
}
