import fs from 'node:fs/promises';
import path from 'node:path';

// The first start: the sites' data copied in from where it used to be (all in Home Assistant's
// config folder), so nothing is lost in the move. Only what isn't in the data folder yet is
// copied, and the originals are left where they are, to be deleted by hand once checked (the
// ones in www can be read without signing in). What happened is kept in .import.json and shown
// on the add-on's own page; it can be run again (POST /api/import), copying only what's missing.

export const SOURCES = [
  ['www/beech-cottage-data/settings/settings.log', 'beech/settings.log'],
  ['www/beech-cottage-data/all-done.png', 'beech/all-done.png'],
  ['www/beech-cottage-data/photos/', 'photos/'],
  ['www/worksite-data/clockings/clockings.csv', 'worksite/clockings.csv'],
  ['www/worksite-data/settings/settings.log', 'worksite/settings.log'],
  ['beech-cottage-private/persona/location/visits.yaml', 'persona/location/visits.yaml'],
  ['beech-cottage-private/persona/location/edits.yaml', 'persona/location/edits.yaml'],
];
const exists = (p) => fs.access(p).then(() => true, () => false);

export async function importOld(haConfig, root) {
  const report = { at: new Date().toISOString(), copied: [], already: [], missing: [] };
  const copy = async (from, to) => {
    if (await exists(to)) { report.already.push(path.relative(root, to)); return; }
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
    report.copied.push({ from: `/config/${path.relative(haConfig, from)}`, to: path.relative(root, to) });
  };
  for (const [from, to] of SOURCES) {
    const src = path.join(haConfig, from);
    try {
      if (from.endsWith('/')) {
        const names = (await fs.readdir(src, { withFileTypes: true })).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name);
        for (const n of names) await copy(path.join(src, n), path.join(root, to, n));
      } else await copy(src, path.join(root, to));
    } catch (e) {
      if (e.code === 'ENOENT') report.missing.push(`/config/${from}`);
      else throw e;
    }
  }
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, '.import.json'), JSON.stringify(report, null, 2));
  return report;
}

// The last report, or null if it's never run.
export async function lastImport(root) {
  try { return JSON.parse(await fs.readFile(path.join(root, '.import.json'), 'utf8')); } catch { return null; }
}
