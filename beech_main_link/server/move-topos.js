import fs from 'node:fs/promises';
import path from 'node:path';

// Topos (Beech Cottage's topos.html) took over what was Persona's: its location history and its
// National Trust map. Their folders moved with it, from persona/ to topos/ in the data folder:
// moved once, on the first start after (each one only if it's not in topos/ already: never over
// anything), and persona/ taken away if that leaves it empty. Returns what was moved.
const PARTS = ['location', 'national-trust'];
const exists = (p) => fs.access(p).then(() => true, () => false);

export async function movePersonaToTopos(root) {
  const moved = [];
  const left = [];
  for (const part of PARTS) {
    const from = path.join(root, 'persona', part);
    const to = path.join(root, 'topos', part);
    if (!(await exists(from))) continue;
    if (await exists(to)) { left.push(`persona/${part}`); continue; }
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.rename(from, to);
    moved.push(`persona/${part} → topos/${part}`);
  }
  // (persona/ gone, if nothing's left in it)
  await fs.rmdir(path.join(root, 'persona')).catch(() => {});
  return { moved, left };
}
