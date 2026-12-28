import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseKml, merge, idOf, photoUrl, createNationalTrust } from '../server/integrations/national-trust.js';

const placemark = (name, lon, lat, extra = '') => `<Placemark><name><![CDATA[${name}]]></name>${extra}<Point><coordinates>
  ${lon},${lat},0
</coordinates></Point></Placemark>`;
const kml = (...pms) => `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>National Trust Badges</name><Folder>${pms.join('')}</Folder></Document></kml>`;
const PHOTO = 'https://mymaps.usercontent.google.com/hostedimage/m/*/3ABk?authuser=0&amp;fife=s16383';

test('the feed: names, where, photo and video; two of one name both kept', () => {
  const got = parseKml(kml(
    placemark('Stourhead', -2.3201, 51.1063, `<description><![CDATA[Badge in the shop<br>By the lake]]></description><ExtendedData><Data name="gx_media_links"><value><![CDATA[${PHOTO.replace('&amp;', '&')} https://www.youtube.com/watch?v=abcdefghijk]]></value></Data></ExtendedData>`),
    placemark('Penrhyn Castle &amp; Garden', -4.0956, 53.2253),
    placemark('Stourhead', -2.3, 51.1),
    '<Placemark><name>No point</name></Placemark>',
  ));
  assert.deepEqual(got.map((p) => p.id), ['stourhead', 'penrhyn-castle-and-garden', 'stourhead-2']);
  assert.equal(got[0].lat, 51.1063);
  assert.equal(got[0].lon, -2.3201);
  assert.match(got[0].photo, /^https:\/\/mymaps\.usercontent\.google\.com\/.*fife=s16383$/);
  assert.equal(got[0].video, 'abcdefghijk');
  assert.equal(got[0].about, 'Badge in the shop\nBy the lake');
  assert.equal(got[1].name, 'Penrhyn Castle & Garden');
  assert.equal(photoUrl(got[0].photo).endsWith('fife=s1000'), true);
  assert.equal(idOf('Bateman’s'), 'bateman-s');
});

test('merging: only ever added to; gone ones kept and marked, and unmarked if they come back', () => {
  const a = { id: 'a', name: 'A', lat: 1, lon: 1 };
  const b = { id: 'b', name: 'B', lat: 2, lon: 2 };
  const c = { id: 'c', name: 'C', lat: 3, lon: 3 };
  let r = merge({}, [a, b], 't1');
  assert.deepEqual(r.added, ['a', 'b']);
  r = merge(r.places, [a, { ...c }], 't2');
  assert.deepEqual([r.added, r.gone, r.back], [['c'], ['b'], []]);
  assert.equal(r.places.b.gone, 't2');
  assert.equal(r.places.b.added, 't1');
  r = merge(r.places, [a, b, { ...c, lat: 3.5 }], 't3');
  assert.deepEqual([r.added, r.gone, r.back], [[], [], ['b']]);
  assert.equal(r.places.b.gone, null);
  assert.equal(r.places.c.lat, 3.5);
});

test('kept in the data folder: synced, photos downloaded, hidden, linked', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nt-'));
  let feedText = kml(placemark('Stourhead', -2.32, 51.1, `<ExtendedData><Data name="gx_media_links"><value>https://example.com/stourhead.jpg</value></Data></ExtendedData>`), placemark('Killerton', -3.45, 50.79));
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    if (url.startsWith('https://feed')) return new Response(feedText, { status: 200 });
    return new Response(Buffer.from('JPEGDATA'), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  };
  try {
    const nt = createNationalTrust({ dataDir, feed: 'https://feed/kml', fetchImpl });
    // (before a sync: the map as it was, 139 places)
    assert.equal((await nt.list()).places.length, 139);
    const first = await nt.sync();
    assert.deepEqual(first.added, []); // (both were on the map already)
    assert.equal(first.gone.length, 137); // (the rest aren't in this feed: kept, marked)
    await nt.photosDone();
    let l = await nt.list();
    const st = l.places.find((p) => p.id === 'stourhead');
    assert.equal(st.hasPhoto, true);
    assert.equal(st.gone, null);
    assert.equal((await nt.photo('stourhead')).body.toString(), 'JPEGDATA');
    // gone from the feed: kept, marked; then taken off the map
    feedText = kml(placemark('Stourhead', -2.32, 51.1));
    const r = await nt.sync();
    assert.ok(r.gone.includes('killerton'));
    l = await nt.list();
    assert.ok(l.places.find((p) => p.id === 'killerton').gone);
    await nt.hide('killerton');
    assert.equal((await nt.list()).places.find((p) => p.id === 'killerton').hidden, true);
    // a feed that can't be read changes nothing
    feedText = 'not a map';
    assert.match((await nt.sync()).error, /no places/);
    await nt.photosDone();
    assert.equal((await nt.list()).places.find((p) => p.id === 'stourhead').gone, null);
    // links: a Persona place goes with one National Trust place
    await nt.link('stourhead', { key: 'k1', name: 'Stourhead', town: 'Mere', lat: 51.1, lon: -2.32 });
    await nt.link('killerton', { key: 'k1', name: 'Stourhead', town: 'Mere' });
    l = await nt.list();
    assert.deepEqual(Object.keys(l.links), ['killerton']);
    await nt.unlink('killerton', 'k1');
    await nt.turnDown('stourhead', 'k2');
    l = await nt.list();
    assert.deepEqual(l.links, {});
    assert.deepEqual(l.turnedDown, [['stourhead', 'k2']]);
    // planned visits: one event with one place; removed again
    await nt.plan('stourhead', { key: 'cal:u1|2027-03-01', title: 'Stourhead day out', location: 'Stourhead, Mere', start: '2027-03-01', allDay: true });
    await nt.plan('killerton', { key: 'cal:u1|2027-03-01', title: 'Stourhead day out', start: '2027-03-01' });
    l = await nt.list();
    assert.deepEqual(l.planned.map((x) => [x.id, x.key]), [['killerton', 'cal:u1|2027-03-01']]);
    await nt.unplan('killerton', 'cal:u1|2027-03-01');
    assert.deepEqual((await nt.list()).planned, []);
    // kept: read again from the folder
    const again = createNationalTrust({ dataDir, feed: 'https://feed/kml', fetchImpl });
    assert.equal((await again.list()).places.find((p) => p.id === 'killerton').hidden, true);
    await again.photosDone();
  } finally {
    await new Promise((r) => setTimeout(r, 50));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
