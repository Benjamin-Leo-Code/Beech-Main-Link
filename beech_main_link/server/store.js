import fs from 'node:fs/promises';
import path from 'node:path';

// The general file store: the sites keep their data as files in one private folder (README, "The
// data folder"), each in its own subfolder, and this reads, writes, adds to and deletes them. It
// never reaches outside the folder: every path is checked, part by part.

const PART = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,99}$/;
const TYPES = {
  log: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', yaml: 'text/yaml; charset=utf-8',
  yml: 'text/yaml; charset=utf-8', json: 'application/json; charset=utf-8', md: 'text/markdown; charset=utf-8',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
};
export const typeOf = (name) => TYPES[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
const bad = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// A path in the folder, as given ("worksite/clockings.csv"): its parts checked (no "..", nothing
// hidden, no odd characters, at most six deep), then made absolute inside the folder.
export function safePath(root, rel) {
  const parts = String(rel || '').split('/').filter(Boolean);
  if (!parts.length || parts.length > 6 || !parts.every((p) => PART.test(p) && !/^\.+$/.test(p))) throw bad(`Not a path in the data folder: ${rel}`);
  const full = path.resolve(root, ...parts);
  if (!full.startsWith(root + path.sep)) throw bad(`Not a path in the data folder: ${rel}`);
  return full;
}

export function createStore(root) {
  // (writes to the same file one after another, so lines added at once never interleave)
  const queues = new Map();
  const serial = (file, fn) => {
    const next = (queues.get(file) || Promise.resolve()).then(fn, fn);
    queues.set(file, next.catch(() => {}));
    return next;
  };
  const missing = (e, rel) => { if (e.code === 'ENOENT') throw bad(`${rel} isn’t in the data folder`, 404); throw e; };

  return {
    root,
    async read(rel) {
      const file = safePath(root, rel);
      try { return { type: typeOf(file), body: await fs.readFile(file) }; } catch (e) { return missing(e, rel); }
    },
    // The files and folders in a folder ('' for the top): [{ name, folder, size, modified }].
    async list(rel = '') {
      const dir = rel ? safePath(root, rel) : root;
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch (e) { return missing(e, rel || '/'); }
      const out = [];
      for (const e of entries) {
        if (e.name.startsWith('.') || !(e.isFile() || e.isDirectory())) continue;
        const s = await fs.stat(path.join(dir, e.name));
        out.push({ name: e.name, folder: e.isDirectory(), size: e.isFile() ? s.size : null, modified: s.mtime.toISOString() });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
    // The whole file, replaced (written beside it, then swapped in, so it's never half written).
    write(rel, body) {
      const file = safePath(root, rel);
      return serial(file, async () => {
        await fs.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.writeFile(tmp, body);
        await fs.rename(tmp, file);
        return { ok: true };
      });
    },
    // Text added to the end (a new line after it, if it hasn't one), the file made if need be.
    append(rel, text) {
      const file = safePath(root, rel);
      const line = String(text);
      return serial(file, async () => {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.appendFile(file, line.endsWith('\n') ? line : `${line}\n`);
        return { ok: true };
      });
    },
    remove(rel) {
      const file = safePath(root, rel);
      return serial(file, async () => {
        try { await fs.unlink(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        return { ok: true };
      });
    },
  };
}
