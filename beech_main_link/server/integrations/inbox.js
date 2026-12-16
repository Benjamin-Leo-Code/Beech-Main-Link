/**
 * The BeechHut Inbox: documents waiting to go to Paperless-ngx, from two places.
 *  - Gmail: the emails with one label (`Paperless`), read over IMAP with an app password; and,
 *    if it's set up, a second label for password-protected PDFs (`Payslips`, say), whose PDF
 *    attachments are unlocked with the password in the settings (qpdf), so they're shown and
 *    uploaded without it.
 *    A third label (`PaperlessPDF`) is for emails wanted only for their PDFs: like the
 *    password-protected label's, its emails offer only their PDF attachments, not the email itself
 *    (or their pictures), and go to the Bin once those are all dealt with.
 *  - Scans: PDFs and pictures in a folder; and emails saved there as .eml files, which are
 *    dealt with as the Paperless label's are (the file deleted, not binned, once they're done) (a share on Unraid, added to Home Assistant's storage).
 *
 * Only PDFs are ever uploaded. A PDF attachment or scan goes as it is; a picture is made into a
 * PDF first (Gotenberg's Chrome printer), shown, and then uploaded. An email isn't uploaded
 * itself: it can be made into a PDF, which BeechHut lists under it like an attachment, to be
 * uploaded like any other PDF (or taken off the list again, which throws the PDF away). Each of
 * an email's attachments is dealt with on its own: uploaded, or removed from the list. The email
 * goes to Gmail's Bin once its attachments are all dealt with, unless it's been made into a PDF:
 * then it waits for that to be uploaded (or thrown away) too. An email with no attachments goes
 * once its PDF's uploaded. Deleting (dismissing) an email bins it whatever's left, its attachments
 * and PDF going with it. A scan's deleted once it's uploaded, or dismissed.
 *
 * Kept in the data folder's inbox/: state.json (what's been uploaded, and the PDFs made) and
 * made/ (those PDFs, until their item's gone).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { inlineImages } from './inline-images.js';

const IMAGE = /^image\/(jpeg|png|gif|webp)$/i;
/** An email: from Gmail, or a .eml file in the scans folder. */
export const isMail = (it) => it.source === 'gmail' || it.source === 'eml';
const SCAN_TYPES = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const LIST_KEEP_MS = 20000;
const MAX_EMAILS = 200;
const err = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const b64url = (s) => Buffer.from(s).toString('base64url');
const unb64url = (s) => Buffer.from(s, 'base64url').toString();
const when = (d) => {
  const t = d ? new Date(d) : null;
  if (!t || Number.isNaN(+t)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
};
const who = (a) => (a?.value || a || []).map?.((x) => (x.name ? `${x.name} <${x.address}>` : x.address)).filter(Boolean).join(', ') || '';
const fileSafe = (s) => String(s || 'Document').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Document';

/** Done with: a scan once it's uploaded; an email once it's uploaded and each of its attachments
 * is uploaded or removed from the list (then it goes to Gmail's Bin). */
export function finished(it) {
  if (!isMail(it)) return true;
  const email = it.parts.find((x) => x.kind === 'email');
  const atts = it.parts.filter((x) => x.kind !== 'email');
  if (!atts.every((x) => x.uploaded || x.skipped)) return false;
  // the attachments are done: the email goes, unless it's been made into a PDF that's waiting
  // (or it had no attachments, so its own PDF is the only thing it's for)
  if (!email || email.uploaded) return true;
  return atts.length > 0 && !email.made;
}
/** What's waiting in it, counted as BeechHut lists it: each attachment (till it's uploaded or
 * removed), the email's PDF once made (till it's uploaded), and an email with no attachments
 * (till it's made into a PDF); a scan, one. */
export function waiting(it) {
  if (!isMail(it)) return 1;
  const email = it.parts.find((x) => x.kind === 'email');
  const atts = it.parts.filter((x) => x.kind !== 'email');
  const n = atts.filter((x) => !x.uploaded && !x.skipped).length;
  if (!email || email.uploaded) return n;
  return n + (email.made || !atts.length ? 1 : 0);
}

/** The email laid out for showing (`preview`: online pictures blocked) or printing to PDF. */
export function emailPage(mail, { preview = false } = {}) {
  // pictures inside the email (cid:) put in as data
  let html = mail.html || '';
  for (const a of mail.attachments || []) {
    if (!a.cid || !a.content) continue;
    const data = `data:${a.contentType};base64,${a.content.toString('base64')}`;
    html = html.split(`cid:${a.cid}`).join(data);
  }
  // (nothing runs: no scripts, in the preview or the PDF)
  html = html.replace(/<script\b[^]*?<\/script\s*>/gi, '').replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  const body = html || `<pre style="white-space:pre-wrap;font:inherit;margin:0">${esc(mail.text || '')}</pre>`;
  const head = `<table class="bh-head" style="width:100%;border-collapse:collapse;margin:0 0 14px;font:13px/1.4 Arial,Helvetica,sans-serif;color:#222;border-bottom:1px solid #bbb">
    ${[['From', who(mail.from)], ['To', who(mail.to)], ['Date', when(mail.date)], ['Subject', mail.subject || '']].filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:2px 10px 2px 0;color:#666;white-space:nowrap;vertical-align:top">${k}</td><td style="padding:2px 0;${k === 'Subject' ? 'font-weight:bold' : ''}">${esc(v)}</td></tr>`).join('')}
  </table>`;
  const csp = preview ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">` : '';
  const base = '<meta charset="utf-8"><base target="_blank"><style>html{background:#fff}body{margin:0;padding:16px;color:#222;font:14px/1.45 Arial,Helvetica,sans-serif}img{max-width:100%;height:auto}</style>';
  // (an email that's a whole page keeps its own head; ours goes in first)
  if (/<html[\s>]/i.test(body)) {
    let page = body;
    page = /<head[\s>]/i.test(page) ? page.replace(/<head([^>]*)>/i, `<head$1>${csp}${base}`) : page.replace(/<html([^>]*)>/i, `<html$1><head>${csp}${base}</head>`);
    page = /<body[\s>]/i.test(page) ? page.replace(/<body([^>]*)>/i, `<body$1>${head}`) : page.replace(/<\/head>/i, `</head><body>${head}`);
    return `<!doctype html>${page.replace(/^\s*<!doctype[^>]*>/i, '')}`;
  }
  return `<!doctype html><html><head>${csp}${base}</head><body>${head}${body}</body></html>`;
}

/** A picture on an A4 page. */
const picturePage = (type, bytes) => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100%}</style></head><body><img src="data:${type};base64,${bytes.toString('base64')}"></body></html>`;

// The attachments worth uploading in an IMAP body structure: PDFs and pictures that are
// attachments (not pictures inside the email).
function attachmentsOf(node, out = []) {
  if (!node) return out;
  if (node.childNodes?.length) { for (const n of node.childNodes) attachmentsOf(n, out); return out; }
  const type = (node.type || '').toLowerCase();
  const name = node.dispositionParameters?.filename || node.parameters?.name || '';
  const attached = node.disposition === 'attachment' || (name && node.disposition !== 'inline');
  if (type === 'application/pdf' || (type === 'application/octet-stream' && /\.pdf$/i.test(name))) out.push({ part: node.part || '1', name: name || 'attachment.pdf', type: 'application/pdf', size: node.size || 0 });
  else if (IMAGE.test(type) && attached) out.push({ part: node.part || '1', name: name || `picture.${type.split('/')[1]}`, type, size: node.size || 0 });
  return out;
}

// A password-protected PDF unlocked with qpdf (the password in a file only it can read, not on
// its command line), so it's shown and uploaded without the password. One that isn't locked
// comes through as it is.
export async function unlockPdf(bytes, password, tmpRoot) {
  await fs.mkdir(tmpRoot, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(tmpRoot, 'unlock-'));
  try {
    await fs.writeFile(path.join(tmp, 'in.pdf'), bytes);
    await fs.writeFile(path.join(tmp, 'password'), password, { mode: 0o600 });
    const code = await new Promise((ok) => {
      execFile('qpdf', [`--password-file=${path.join(tmp, 'password')}`, '--decrypt', path.join(tmp, 'in.pdf'), path.join(tmp, 'out.pdf')], { timeout: 60000 }, (e, _out, stderr) => {
        if (e?.code === 'ENOENT') return ok({ missing: true });
        ok({ status: e ? e.code : 0, stderr: String(stderr || '') });
      });
    });
    if (code.missing) throw err('qpdf isn’t installed, so the PDF can’t be unlocked', 500);
    // (qpdf: 0 fine, 3 fine with warnings)
    if (code.status !== 0 && code.status !== 3) {
      throw err(/password/i.test(code.stderr) ? 'The PDF didn’t open with the password in the add-on’s settings' : `Couldn’t unlock the PDF (${code.stderr.trim().split('\n')[0] || `qpdf ${code.status}`})`, 422);
    }
    return await fs.readFile(path.join(tmp, 'out.pdf'));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}


export function createInbox({ gmail, scans, gotenberg, paperless, dataDir, pictures = {} }) {
  const dir = path.join(dataDir, 'inbox');
  const madeDir = path.join(dir, 'made');
  const stateFile = path.join(dir, 'state.json');
  let state = null;
  const load = async () => {
    if (state) return state;
    try { state = JSON.parse(await fs.readFile(stateFile, 'utf8')); } catch { state = {}; }
    return state;
  };
  const save = async () => {
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${stateFile}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state, null, 2));
    await fs.rename(tmp, stateFile);
  };
  const entry = (id) => {
    const e = (state[id] ||= { uploaded: [], made: {}, tasks: {} });
    e.skipped ||= [];
    return e;
  };

  /* ---------- Gmail ---------- */

  async function imap(fn) {
    const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: gmail.user, pass: gmail.password }, logger: false, socketTimeout: 30000 });
    client.on('error', () => {}); // (a dropped connection is reported by the call that needed it)
    try {
      await client.connect();
    } catch (e) {
      throw err(/auth|credentials|login/i.test(`${e.responseText || ''} ${e.message}`) ? 'Gmail turned down the sign-in: check the address and app password' : `Couldn’t reach Gmail (${e.message})`, 502);
    }
    try { return await fn(client); } finally { await client.logout().catch(() => {}); }
  }
  const openLabel = async (client, label) => {
    try { return await client.mailboxOpen(label); } catch { throw err(`There's no Gmail label called “${label}”`, 404); }
  };
  // The labels read: the Inbox's own; the one for PDFs only; and the one for password-protected
  // PDFs (if they're set up). The last two are `pdfOnly`: their emails offer only their PDFs.
  const labels = gmail ? [
    { key: 'g', label: gmail.label, pdfPassword: null, error: 'gmail' },
    ...(gmail.pdfLabel ? [{ key: 'f', label: gmail.pdfLabel, pdfPassword: null, pdfOnly: true, error: 'pdfLabel' }] : []),
    ...(gmail.locked ? [{ key: 'p', label: gmail.locked.label, pdfPassword: gmail.locked.password, pdfOnly: true, error: 'locked' }] : []),
  ] : [];
  const labelOf = (it) => labels.find((l) => l.label === it.mailbox) || labels[0];
  async function gmailList({ key, label, pdfPassword, pdfOnly = false }) {
    return imap(async (client) => {
      const box = await openLabel(client, label);
      if (!box.exists) return [];
      const from = Math.max(1, box.exists - MAX_EMAILS + 1);
      const items = [];
      for await (const m of client.fetch(`${from}:*`, { uid: true, envelope: true, bodyStructure: true, internalDate: true })) {
        const e = m.envelope || {};
        const sender = e.from?.[0];
        const email = { id: 'email', kind: 'email', name: e.subject || 'Email' };
        let atts = attachmentsOf(m.bodyStructure).map((a) => ({ id: `p${a.part.replace(/\./g, '_')}`, kind: a.type === 'application/pdf' ? 'pdf' : 'image', name: a.name, type: a.type, size: a.size, imapPart: a.part }));
        // (a PDFs-only label: just the PDFs; an email with none keeps itself, only to be deleted)
        if (pdfOnly) atts = atts.filter((a) => a.kind === 'pdf');
        items.push({
          id: `${key}${box.uidValidity}-${m.uid}`, source: 'gmail', uid: m.uid, mailbox: label, label, locked: Boolean(pdfPassword),
          pdfOnly, ...(pdfOnly && !atts.length ? { noPdf: true } : {}),
          title: e.subject || '(no subject)', from: sender ? sender.name || sender.address : '', date: (e.date || m.internalDate)?.toISOString?.() || null,
          parts: pdfOnly ? (atts.length ? atts : [email]) : [email, ...atts],
        });
      }
      return items;
    });
  }
  const mails = new Map(); // id → parsed email (a few, for previews and PDFs)
  async function gmailMessage(item) {
    if (mails.has(item.id)) return mails.get(item.id);
    const mail = await imap(async (client) => {
      await openLabel(client, item.mailbox);
      const m = await client.fetchOne(String(item.uid), { source: true }, { uid: true });
      if (!m?.source) throw err('That email isn’t in the label any more', 404);
      return simpleParser(m.source);
    });
    mails.set(item.id, mail);
    if (mails.size > 8) mails.delete(mails.keys().next().value);
    return mail;
  }
  async function gmailAttachment(item, part) {
    return imap(async (client) => {
      await openLabel(client, item.mailbox);
      const { content } = await client.download(String(item.uid), part.imapPart, { uid: true });
      const chunks = [];
      for await (const c of content) chunks.push(c);
      return Buffer.concat(chunks);
    });
  }
  // To Gmail's Bin (whatever it's called in this account's language: its special-use \Trash).
  async function gmailBin(item) {
    await imap(async (client) => {
      const bin = (await client.list()).find((b) => b.specialUse === '\\Trash');
      if (!bin) throw err('Couldn’t find Gmail’s Bin', 502);
      await openLabel(client, item.mailbox);
      await client.messageMove(String(item.uid), bin.path, { uid: true });
    });
    mails.delete(item.id);
  }

  const unlock = (bytes, password) => unlockPdf(bytes, password, dir);

  /* ---------- Scans ---------- */

  async function scanList() {
    let names;
    try { names = await fs.readdir(scans.folder, { withFileTypes: true }); } catch (e) { throw err(`Can’t read the scans folder ${scans.folder} (${e.code || e.message})`, 502); }
    const items = [];
    for (const d of names) {
      const ext = path.extname(d.name).toLowerCase();
      if (d.isFile() && ext === '.eml' && !d.name.startsWith('.')) {
        const it = await emlItem(d.name).catch(() => null);
        if (it) items.push(it);
        continue;
      }
      if (!d.isFile() || !SCAN_TYPES[ext] || d.name.startsWith('.')) continue;
      const st = await fs.stat(path.join(scans.folder, d.name)).catch(() => null);
      if (!st) continue;
      const type = SCAN_TYPES[ext];
      items.push({ id: `s-${b64url(d.name)}`, source: 'scan', file: d.name, title: d.name, from: 'Scans', date: st.mtime.toISOString(),
        parts: [{ id: 'file', kind: type === 'application/pdf' ? 'pdf' : 'image', name: d.name, type, size: st.size }] });
    }
    return items;
  }
  // An email saved as a .eml file: read with mailparser (kept, till the file changes), its parts
  // as a Gmail email's: the email, then the PDFs and attached pictures (not pictures inside it).
  const emls = new Map(); // file → { stamp, mail }
  async function emlMessage(file) {
    const full = path.join(scans.folder, path.basename(file));
    const st = await fs.stat(full);
    const stamp = `${st.size}/${+st.mtime}`;
    const had = emls.get(file);
    if (had?.stamp === stamp) return { mail: had.mail, st };
    const mail = await simpleParser(await fs.readFile(full));
    emls.set(file, { stamp, mail });
    return { mail, st };
  }
  const emlAttachments = (mail) => (mail.attachments || []).map((a, i) => ({ a, i })).filter(({ a }) => {
    const type = (a.contentType || '').toLowerCase();
    if (type === 'application/pdf' || (type === 'application/octet-stream' && /\.pdf$/i.test(a.filename || ''))) return true;
    return IMAGE.test(type) && !a.related && (a.contentDisposition === 'attachment' || Boolean(a.filename));
  });
  async function emlItem(file) {
    const { mail, st } = await emlMessage(file);
    const sender = mail.from?.value?.[0];
    return {
      id: `e-${b64url(file)}`, source: 'eml', file, title: mail.subject || file.replace(/\.eml$/i, ''),
      from: sender ? sender.name || sender.address : '', date: (mail.date || st.mtime).toISOString(),
      parts: [{ id: 'email', kind: 'email', name: mail.subject || 'Email' }, ...emlAttachments(mail).map(({ a, i }) => {
        const pdf = /pdf/i.test(a.contentType || '') || /\.pdf$/i.test(a.filename || '');
        return { id: `a${i}`, kind: pdf ? 'pdf' : 'image', name: a.filename || (pdf ? 'attachment.pdf' : 'picture'), type: pdf ? 'application/pdf' : a.contentType, size: a.size || a.content?.length || 0 };
      })],
    };
  }
  /** An email's parsed message: from Gmail, or its .eml file. */
  const messageOf = async (it) => (it.source === 'eml' ? (await emlMessage(it.file)).mail : gmailMessage(it));

  const scanPath = (item) => {
    const p = path.join(scans.folder, path.basename(item.file));
    if (path.dirname(p) !== path.resolve(scans.folder)) throw err('Not in the scans folder', 400);
    return p;
  };

  /* ---------- The list ---------- */

  let listed = null; // { at, items, errors }
  async function list({ fresh = false } = {}) {
    if (!fresh && listed && Date.now() - listed.at < LIST_KEEP_MS) return listed;
    await load();
    const errors = {};
    const got = await Promise.all([
      ...labels.map((l) => gmailList(l).catch((e) => { errors[l.error] = e.message; return []; })),
      scans ? scanList().catch((e) => { errors.scans = e.message; return []; }) : [],
    ]);
    const items = got.flat().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    // (what's been made and uploaded, from the state; and the state of items gone since forgotten)
    const ids = new Set(items.map((x) => x.id));
    for (const id of Object.keys(state)) if (!ids.has(id) && !Object.keys(errors).length) await forget(id);
    for (const it of items) {
      const e = state[it.id];
      for (const p of it.parts) {
        p.made = Boolean(e?.made?.[p.id]);
        p.uploaded = Boolean(e?.uploaded?.includes(p.id));
        p.skipped = Boolean(e?.skipped?.includes(p.id));
        if (e?.tasks?.[p.id]) p.task = e.tasks[p.id];
      }
    }
    listed = { at: Date.now(), items, errors };
    return listed;
  }
  async function itemOf(id) {
    let it = (await list()).items.find((x) => x.id === id);
    if (!it) it = (await list({ fresh: true })).items.find((x) => x.id === id);
    if (!it) throw err('That document isn’t in the Inbox any more', 404);
    return it;
  }
  const partOf = (it, partId) => {
    const p = it.parts.find((x) => x.id === partId);
    if (!p) throw err('No such part of that document', 404);
    return p;
  };
  async function forget(id) {
    const e = state[id];
    if (e) for (const f of Object.values(e.made || {})) await fs.rm(path.join(madeDir, path.basename(f)), { force: true });
    delete state[id];
    mails.delete(id);
    await save();
  }

  /** The part as it is (a PDF, or a picture). */
  async function original(it, p) {
    if (it.source === 'scan') return { type: p.type, body: await fs.readFile(scanPath(it)) };
    if (p.kind === 'email') throw err('The email itself isn’t a file: make it into a PDF', 400);
    if (it.source === 'eml') {
      const a = (await emlMessage(it.file)).mail.attachments?.[Number(p.id.slice(1))];
      if (!a) throw err('That attachment isn’t in the email any more', 404);
      return { type: p.type, body: a.content };
    }
    const body = await gmailAttachment(it, p);
    const pw = labelOf(it).pdfPassword;
    return { type: p.type, body: pw && p.kind === 'pdf' ? await unlock(body, pw) : body };
  }
  /** The part's PDF: itself if it's one, else the one made. */
  async function pdfOf(it, p) {
    if (p.kind === 'pdf') return (await original(it, p)).body;
    const f = state[it.id]?.made?.[p.id];
    if (!f) throw err('Make the PDF first', 409);
    return fs.readFile(path.join(madeDir, path.basename(f)));
  }

  /* ---------- Making PDFs (Gotenberg) ---------- */

  async function print(html, { fit = false } = {}) {
    if (!gotenberg) throw err('Gotenberg isn’t set up: add its address on the add-on’s Configuration tab', 503);
    const form = new FormData();
    form.append('files', new Blob([html], { type: 'text/html' }), 'index.html');
    // A4, 1 cm margins, backgrounds printed; "shrink to fit" for wide emails
    for (const [k, v] of Object.entries({ paperWidth: '8.27', paperHeight: '11.69', marginTop: '0.4', marginBottom: '0.4', marginLeft: '0.4', marginRight: '0.4', printBackground: 'true', ...(fit ? { scale: '0.7' } : {}) })) form.append(k, v);
    let res;
    for (let go = 1; ; go++) {
      try {
        res = await fetch(`${gotenberg.url}/forms/chromium/convert/html`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
        break;
      } catch (e) {
        const code = e.cause?.code || e.name || e.message;
        // a dropped connection (a stale one reused, or Gotenberg restarting) is tried once more
        if (go === 1 && /ECONNRESET|EPIPE|UND_ERR_SOCKET|other side closed/i.test(`${code} ${e.cause?.message || ''}`)) { await new Promise((r) => setTimeout(r, 1500)); continue; }
        throw err(await gotenbergTrouble(code), 502);
      }
    }
    if (!res.ok) throw err(`Gotenberg couldn’t make the PDF (HTTP ${res.status}: ${(await res.text()).slice(0, 200)})`, 502);
    return Buffer.from(await res.arrayBuffer());
  }
  /** Why Gotenberg didn't answer, as plainly as its /health can say. */
  async function gotenbergTrouble(code) {
    if (code === 'TimeoutError') return 'Gotenberg took over a minute and was given up on: try Make PDF again, or check its container’s log';
    let health;
    try {
      const r = await fetch(`${gotenberg.url}/health`, { signal: AbortSignal.timeout(5000) });
      health = r.ok ? await r.json().catch(() => null) : null;
      if (!health?.status) return `Something answers at ${gotenberg.url}, but it isn’t Gotenberg: check the Gotenberg address on the Configuration tab (${code})`;
    } catch (e) {
      const why = e.cause?.code || code;
      if (/ECONNRESET|EPIPE|UND_ERR_SOCKET/.test(why)) return `Gotenberg at ${gotenberg.url} cut the connection off as soon as Home Assistant connected (${why}), even for its health check. If it opens in a browser, something between Home Assistant and that machine is resetting the connection (a firewall, or the router’s intrusion prevention): try curl -v ${gotenberg.url}/health from Home Assistant’s Terminal`;
      return `Couldn’t reach Gotenberg at ${gotenberg.url} (${why}): check its container’s running and the address on the Configuration tab`;
    }
    if (health.status !== 'up') return `Gotenberg says its Chrome is down (${JSON.stringify(health.details?.chromium?.status || health.status)}): restart its container`;
    return `Gotenberg dropped the connection while making the PDF (${code}). It’s running now, so it probably restarted mid-job: its Chrome may be short of memory. Check its container’s log, give it more memory, then try again`;
  }
  async function makePdf(id, partId, { fit = false } = {}) {
    const it = await itemOf(id);
    const p = partOf(it, partId);
    if (p.kind === 'pdf') throw err('That’s a PDF already', 400);
    if (it.pdfOnly) throw err(`The ${it.label} label’s emails are only for their PDFs`, 400);
    if (p.uploaded) throw err('That’s been uploaded already', 409);
    // an email's online pictures are fetched here and put in, so the PDF has them
    let html;
    let found = null;
    if (p.kind === 'email') {
      const r = await inlineImages(emailPage(await messageOf(it)), pictures);
      html = r.html;
      found = { found: r.found, fetched: r.fetched, failed: r.failed };
      if (r.failed.length) console.log(`Make PDF (${it.title}): ${r.fetched} of ${r.found} pictures fetched; not: ${r.failed.map((f) => `${f.site} (${f.why})`).join(', ')}`);
    } else html = picturePage(p.type, (await original(it, p)).body);
    const pdf = await print(html, { fit });
    await fs.mkdir(madeDir, { recursive: true });
    const file = `${crypto.createHash('sha1').update(`${id}/${partId}`).digest('hex')}.pdf`;
    await fs.writeFile(path.join(madeDir, file), pdf);
    entry(id).made[partId] = file;
    await save();
    p.made = true;
    return { ok: true, size: pdf.length, ...(found ? { pictures: found } : {}) };
  }

  /* ---------- Paperless ---------- */

  async function paperlessCall(pathname, init = {}) {
    if (!paperless) throw err('Paperless isn’t set up: add its address and token on the add-on’s Configuration tab', 503);
    let res;
    try {
      res = await fetch(`${paperless.url}${pathname}`, { ...init, headers: { authorization: `Token ${paperless.token}`, accept: 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(60000) });
    } catch (e) { throw err(`Couldn’t reach Paperless (${e.cause?.code || e.message})`, 502); }
    const text = await res.text();
    if (!res.ok) throw err(`Paperless said no (HTTP ${res.status}${res.status === 401 || res.status === 403 ? ': check the token' : `: ${text.slice(0, 200)}`})`, 502);
    try { return JSON.parse(text); } catch { return text; }
  }
  async function bin(it) {
    if (it.source === 'gmail') await gmailBin(it);
    else { await fs.rm(scanPath(it), { force: true }); emls.delete(it.file); }
    await forget(it.id);
    listed = null;
  }
  async function upload(id, partId) {
    const it = await itemOf(id);
    const p = partOf(it, partId);
    if (p.uploaded) throw err('That’s been uploaded already', 409);
    if (p.skipped) throw err('That was removed from the Inbox', 409);
    const pdf = await pdfOf(it, p);
    const name = `${fileSafe(p.kind === 'email' ? it.title : p.name.replace(/\.[a-z0-9]+$/i, ''))}.pdf`;
    const form = new FormData();
    form.append('document', new Blob([pdf], { type: 'application/pdf' }), name);
    const task = await paperlessCall('/api/documents/post_document/', { method: 'POST', body: form });
    const e = entry(id);
    e.uploaded.push(partId);
    if (typeof task === 'string') e.tasks[partId] = task;
    await save();
    p.uploaded = true;
    const done = finished(it);
    if (done) await bin(it);
    return { ok: true, task: typeof task === 'string' ? task : null, gone: done };
  }
  // Dismissed: the email (to Gmail's Bin, whatever's left of it going too) or the scan (deleted).
  // Or, with `partId`, one row of an email's: an attachment, taken off the list without
  // uploading; or the email's PDF, thrown away (the email can be made into one again). Either
  // way the email goes to the Bin if that was the last thing it was waiting for.
  async function dismiss(id, partId = null) {
    const it = await itemOf(id);
    if (isMail(it) && partId) {
      const p = partOf(it, partId);
      if (p.uploaded) throw err('That’s been uploaded already', 409);
      const e = entry(id);
      if (p.kind === 'email') {
        if (!e.made[partId]) throw err('That email hasn’t been made into a PDF', 409);
        await fs.rm(path.join(madeDir, path.basename(e.made[partId])), { force: true });
        delete e.made[partId];
        p.made = false;
      } else {
        if (!e.skipped.includes(partId)) e.skipped.push(partId);
        p.skipped = true;
      }
      await save();
      const done = finished(it);
      if (done) await bin(it);
      return { ok: true, gone: done };
    }
    await bin(it);
    return { ok: true, gone: true };
  }

  async function task(taskId) {
    const r = await paperlessCall(`/api/tasks/?task_id=${encodeURIComponent(taskId)}`);
    const t = Array.isArray(r) ? r[0] : r?.results?.[0];
    if (!t) return { status: 'PENDING' };
    return { status: t.status, result: t.result || '', document: t.related_document || null };
  }

  return {
    setup: { gmail: Boolean(gmail), scans: Boolean(scans), gotenberg: Boolean(gotenberg), paperless: Boolean(paperless), label: gmail?.label || null, pdfLabel: gmail?.pdfLabel || null, lockedLabel: gmail?.locked?.label || null },
    async list() {
      const l = await list();
      return { items: l.items.map(({ uid, file, mailbox, ...x }) => ({ ...x, parts: x.parts.map(({ imapPart, ...p }) => p) })), errors: l.errors };
    },
    async count() { return (await list()).items.reduce((n, it) => n + waiting(it), 0); },
    async preview(id) {
      const it = await itemOf(id);
      if (!isMail(it)) throw err('Only an email has a preview', 400);
      return { html: emailPage(await messageOf(it), { preview: true }) };
    },
    async original(id, partId) { const it = await itemOf(id); return original(it, partOf(it, partId)); },
    async pdf(id, partId) { const it = await itemOf(id); return pdfOf(it, partOf(it, partId)); },
    makePdf, upload, dismiss, task,
    refresh: () => { listed = null; },
  };
}

export const forTesting = { attachmentsOf, emailPage, unb64url };

