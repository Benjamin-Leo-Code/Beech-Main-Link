import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { movePersonaToTopos } from '../server/move-topos.js';

test('Persona’s folders moved to topos/, once, never over anything', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'topos-'));
  try {
    await fs.mkdir(path.join(root, 'persona/location'), { recursive: true });
    await fs.writeFile(path.join(root, 'persona/location/visits.yaml'), 'visits: |\n');
    await fs.mkdir(path.join(root, 'persona/national-trust/photos'), { recursive: true });
    await fs.writeFile(path.join(root, 'persona/national-trust/links.json'), '{}');
    let r = await movePersonaToTopos(root);
    assert.deepEqual(r.moved, ['persona/location → topos/location', 'persona/national-trust → topos/national-trust']);
    assert.equal(await fs.readFile(path.join(root, 'topos/location/visits.yaml'), 'utf8'), 'visits: |\n');
    await assert.rejects(fs.access(path.join(root, 'persona'))); // (empty: gone)
    // (again: nothing to move)
    r = await movePersonaToTopos(root);
    assert.deepEqual(r, { moved: [], left: [] });
    // (one in both places: the one in topos/ kept, persona/'s left as it is)
    await fs.mkdir(path.join(root, 'persona/location'), { recursive: true });
    await fs.writeFile(path.join(root, 'persona/location/visits.yaml'), 'old');
    r = await movePersonaToTopos(root);
    assert.deepEqual(r.left, ['persona/location']);
    assert.equal(await fs.readFile(path.join(root, 'topos/location/visits.yaml'), 'utf8'), 'visits: |\n');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
