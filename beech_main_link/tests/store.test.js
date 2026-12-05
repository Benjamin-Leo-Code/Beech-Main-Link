import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore, safePath } from '../server/store.js';
import { importOld } from '../server/import.js';

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'link-'));

test('paths stay inside the data folder', () => {
  const root = '/data/link';
  assert.equal(safePath(root, 'worksite/clockings.csv'), '/data/link/worksite/clockings.csv');
  for (const bad of ['', '../x', 'a/../../x', '.import.json', 'a/.hidden', '/etc/passwd'.slice(1).replace('etc', '..'), 'a\\b', 'a/b/c/d/e/f/g']) {
    assert.throws(() => safePath(root, bad), /Not a path/, bad);
  }
});

test('write, add to, read, list and delete', async () => {
  const s = createStore(await temp());
  await s.write('beech/a.txt', Buffer.from('one'));
  await Promise.all(['two', 'three', 'four'].map((l) => s.append('beech/log.txt', l)));
  assert.equal((await s.read('beech/a.txt')).body.toString(), 'one');
  assert.deepEqual((await s.read('beech/log.txt')).body.toString().trim().split('\n').sort(), ['four', 'three', 'two']);
  assert.deepEqual((await s.list('beech')).map((f) => f.name), ['a.txt', 'log.txt']);
  await s.remove('beech/a.txt');
  await assert.rejects(s.read('beech/a.txt'), (e) => e.statusCode === 404);
});

test('the first start copies what is missing and leaves the originals', async () => {
  const ha = await temp();
  const root = path.join(ha, 'beech-main-link');
  await fs.mkdir(path.join(ha, 'www/worksite-data/clockings'), { recursive: true });
  await fs.writeFile(path.join(ha, 'www/worksite-data/clockings/clockings.csv'), 'c1\n');
  await fs.mkdir(path.join(ha, 'www/beech-cottage-data/photos'), { recursive: true });
  await fs.writeFile(path.join(ha, 'www/beech-cottage-data/photos/p.jpg'), 'x');
  const r = await importOld(ha, root);
  assert.deepEqual(r.copied.map((c) => c.to).sort(), ['photos/p.jpg', 'worksite/clockings.csv']);
  assert.equal(await fs.readFile(path.join(ha, 'www/worksite-data/clockings/clockings.csv'), 'utf8'), 'c1\n');
  await fs.writeFile(path.join(root, 'worksite/clockings.csv'), 'newer\n');
  const again = await importOld(ha, root);
  assert.deepEqual(again.copied, []);
  assert.equal(await fs.readFile(path.join(root, 'worksite/clockings.csv'), 'utf8'), 'newer\n');
});
