import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Tiny JSON-file store for house notes (bin days, alarm codes hint, boiler service dates…), in
 * the data folder's notes/notes.json. */
export function createNotes(dataDir) {
  dataDir = path.join(dataDir, 'notes');
  const file = path.join(dataDir, 'notes.json');
  let queue = Promise.resolve();

  async function read() {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return []; }
  }
  async function write(notes) {
    await fs.mkdir(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(notes, null, 2));
    await fs.rename(tmp, file);
  }
  const serial = (fn) => (queue = queue.then(fn, fn));

  return {
    async list() {
      const notes = await read();
      return notes.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated);
    },
    save(note) {
      return serial(async () => {
        const notes = await read();
        const now = Date.now();
        const clean = { title: String(note.title || '').slice(0, 200), body: String(note.body || '').slice(0, 100000), pinned: Boolean(note.pinned) };
        const existing = note.id && notes.find((n) => n.id === note.id);
        if (existing) Object.assign(existing, clean, { updated: now });
        else notes.push({ id: crypto.randomUUID(), ...clean, created: now, updated: now });
        await write(notes);
        return existing || notes[notes.length - 1];
      });
    },
    // The notes from somewhere else (BeechHut, the add-on before this one), kept as they were:
    // only into an empty notebook, so it can't happen twice.
    bringIn(list) {
      return serial(async () => {
        if ((await read()).length) return { added: 0 };
        const clean = (Array.isArray(list) ? list : []).filter((n) => n && typeof n === 'object').map((n) => ({
          id: crypto.randomUUID(), title: String(n.title || '').slice(0, 200), body: String(n.body || '').slice(0, 100000), pinned: Boolean(n.pinned),
          created: Number(n.created) || Date.now(), updated: Number(n.updated) || Date.now(),
        }));
        if (clean.length) await write(clean);
        return { added: clean.length };
      });
    },
    remove(id) {
      return serial(async () => {
        const notes = await read();
        await write(notes.filter((n) => n.id !== id));
        return { ok: true };
      });
    },
  };
}
