import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInbox, forTesting } from '../server/integrations/inbox.js';

const { attachmentsOf, emailPage } = forTesting;
const { finished, waiting } = await import('../server/integrations/inbox.js');

test('attachments: PDFs and attached pictures, not the pictures inside the email', () => {
  const tree = { childNodes: [
    { part: '1', type: 'text/html' },
    { part: '2', type: 'image/png', disposition: 'inline', parameters: { name: 'logo.png' } },
    { part: '3', type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: 'bill.pdf' }, size: 1200 },
    { part: '4', type: 'image/jpeg', disposition: 'attachment', dispositionParameters: { filename: 'receipt.jpg' } },
    { part: '5', type: 'application/octet-stream', disposition: 'attachment', dispositionParameters: { filename: 'scan.PDF' } },
    { part: '6', type: 'application/zip', disposition: 'attachment', dispositionParameters: { filename: 'x.zip' } },
  ] };
  assert.deepEqual(attachmentsOf(tree).map((a) => [a.part, a.name, a.type]), [
    ['3', 'bill.pdf', 'application/pdf'], ['4', 'receipt.jpg', 'image/jpeg'], ['5', 'scan.PDF', 'application/pdf'],
  ]);
});

test('the email page: header, pictures inside put in, nothing that runs; the preview blocks online pictures', () => {
  const mail = {
    from: { value: [{ name: 'Energy Co', address: 'bills@example.com' }] }, to: { value: [{ address: 'me@example.com' }] },
    date: new Date(2026, 11, 14, 9, 5), subject: 'Your bill <ready>',
    html: '<html><head><title>x</title></head><body onload="evil()"><img src="cid:logo1"><script>evil()</script><p>Hello</p><img src="https://track.example/p.gif"></body></html>',
    attachments: [{ cid: 'logo1', contentType: 'image/png', content: Buffer.from('PNG') }],
  };
  const page = emailPage(mail);
  assert.match(page, /Energy Co &lt;bills@example\.com&gt;/);
  assert.match(page, /2026-12-14 09:05/);
  assert.match(page, /Your bill &lt;ready&gt;/);
  assert.match(page, /src="data:image\/png;base64,UE5H"/);
  assert.doesNotMatch(page, /<script|onload|cid:/);
  assert.doesNotMatch(page, /Content-Security-Policy/); // (printing: online pictures load)
  const preview = emailPage(mail, { preview: true });
  assert.match(preview, /Content-Security-Policy" content="default-src 'none'; img-src data:/);
  // a plain-text email
  assert.match(emailPage({ subject: 'Hi', text: 'a < b' }), /<pre[^>]*>a &lt; b<\/pre>/);
});

// Stand-ins for Gotenberg and Paperless, recording what they're sent.
function fakeServer(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { const body = Buffer.concat(chunks); seen.push({ method: req.method, url: req.url, headers: req.headers, body }); handler(req, res, body); });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() })));
}

test('scans: listed, a picture made into a PDF, uploaded to Paperless, then deleted', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inbox-'));
  const scans = path.join(root, 'scans');
  await fs.mkdir(scans);
  await fs.writeFile(path.join(scans, 'scan-1.pdf'), '%PDF-1.4 scan one');
  await fs.writeFile(path.join(scans, 'photo.jpg'), 'JPEGDATA');
  await fs.writeFile(path.join(scans, 'notes.txt'), 'not a document');
  const gotenberg = await fakeServer((req, res) => { res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7 made'); });
  const paperless = await fakeServer((req, res) => {
    if (req.url.startsWith('/api/tasks/')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify([{ status: 'SUCCESS', result: 'Success. New document id 7 created', related_document: '7' }])); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify('task-123'));
  });
  try {
    const inbox = createInbox({ scans: { folder: scans }, gotenberg: { url: gotenberg.url }, paperless: { url: paperless.url, token: 'TOKEN' }, dataDir: path.join(root, 'data') });
    let { items, errors } = await inbox.list();
    assert.deepEqual(errors, {});
    assert.deepEqual(items.map((x) => x.title).sort(), ['photo.jpg', 'scan-1.pdf']);
    const photo = items.find((x) => x.title === 'photo.jpg');
    const pdfScan = items.find((x) => x.title === 'scan-1.pdf');

    // a PDF scan's PDF is itself; a picture's has to be made first
    assert.equal((await inbox.pdf(pdfScan.id, 'file')).toString(), '%PDF-1.4 scan one');
    await assert.rejects(inbox.pdf(photo.id, 'file'), /Make the PDF first/);
    await assert.rejects(inbox.upload(photo.id, 'file'), /Make the PDF first/);
    await inbox.makePdf(photo.id, 'file', { fit: true });
    const sent = gotenberg.seen[0];
    assert.equal(sent.url, '/forms/chromium/convert/html');
    assert.match(sent.body.toString(), /data:image\/jpeg;base64,/);
    assert.match(sent.body.toString(), /name="scale"\r\n\r\n0\.7/);
    assert.equal((await inbox.pdf(photo.id, 'file')).toString(), '%PDF-1.7 made');

    // uploaded: to Paperless with the token, as a PDF named after the file; then deleted
    const r = await inbox.upload(photo.id, 'file');
    assert.deepEqual(r, { ok: true, task: 'task-123', gone: true });
    const up = paperless.seen.find((x) => x.url === '/api/documents/post_document/');
    assert.equal(up.headers.authorization, 'Token TOKEN');
    assert.match(up.body.toString(), /filename="photo\.pdf"/);
    assert.match(up.body.toString(), /%PDF-1\.7 made/);
    await assert.rejects(fs.stat(path.join(scans, 'photo.jpg')));
    assert.deepEqual(await inbox.task('task-123'), { status: 'SUCCESS', result: 'Success. New document id 7 created', document: '7' });

    // dismissed: deleted without uploading
    await inbox.dismiss(pdfScan.id);
    await assert.rejects(fs.stat(path.join(scans, 'scan-1.pdf')));
    ({ items } = await inbox.list());
    assert.equal(items.length, 0);
    assert.equal(paperless.seen.filter((x) => x.url === '/api/documents/post_document/').length, 1);
  } finally {
    gotenberg.close();
    paperless.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('nothing set up: making and uploading say what is missing', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inbox-'));
  await fs.writeFile(path.join(root, 'a.png'), 'PNG');
  try {
    const inbox = createInbox({ scans: { folder: root }, dataDir: path.join(root, 'data') });
    const { items } = await inbox.list();
    await assert.rejects(inbox.makePdf(items[0].id, 'file'), /Gotenberg isn’t set up/);
    assert.deepEqual(inbox.setup, { gmail: false, scans: true, gotenberg: false, paperless: false, label: null, pdfLabel: null, lockedLabel: null });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('a password-protected PDF is unlocked with the password, so it goes on without one', async (t) => {
  const { execFileSync } = await import('node:child_process');
  try { execFileSync('qpdf', ['--version']); } catch { t.skip('qpdf isn’t installed here'); return; }
  const { unlockPdf } = await import('../server/integrations/inbox.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inbox-'));
  try {
    execFileSync('qpdf', ['--empty', path.join(root, 'plain.pdf')]);
    execFileSync('qpdf', ['--encrypt', 'Payslip-2026', 'owner-pw', '256', '--', path.join(root, 'plain.pdf'), path.join(root, 'locked.pdf')]);
    const locked = await fs.readFile(path.join(root, 'locked.pdf'));
    assert.match(locked.toString('latin1'), /\/Encrypt/);
    const open = await unlockPdf(locked, 'Payslip-2026', path.join(root, 'tmp'));
    assert.doesNotMatch(open.toString('latin1'), /\/Encrypt/);
    assert.match(open.toString('latin1'), /^%PDF-/);
    await assert.rejects(unlockPdf(locked, 'wrong', path.join(root, 'tmp')), /didn’t open with the password/);
    // one that isn't locked comes through as it is
    assert.match((await unlockPdf(await fs.readFile(path.join(root, 'plain.pdf')), 'Payslip-2026', path.join(root, 'tmp'))).toString('latin1'), /^%PDF-/);
    // (nothing left behind: no copies, no password file)
    assert.deepEqual(await fs.readdir(path.join(root, 'tmp')), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('an email and its attachments: the email goes once they are, unless it was made into a PDF', () => {
  const mail = (email, a, b) => ({ source: 'gmail', parts: [{ id: 'email', kind: 'email', ...email }, { id: 'p2', kind: 'pdf', ...a }, { id: 'p3', kind: 'pdf', ...b }] });
  // nothing done: the two PDFs wait (the email itself isn't something to upload)
  assert.equal(waiting(mail({}, {}, {})), 2);
  assert.equal(finished(mail({}, {}, {})), false);
  // both PDFs dealt with, the email never made into a PDF: it goes (to the Bin)
  assert.equal(waiting(mail({}, { uploaded: true }, { skipped: true })), 0);
  assert.equal(finished(mail({}, { uploaded: true }, { skipped: true })), true);
  // made into a PDF: that waits like an attachment, and keeps the email till it's uploaded
  assert.equal(waiting(mail({ made: true }, {}, {})), 3);
  assert.equal(waiting(mail({ made: true }, { uploaded: true }, { uploaded: true })), 1);
  assert.equal(finished(mail({ made: true }, { uploaded: true }, { uploaded: true })), false);
  assert.equal(finished(mail({ made: true, uploaded: true }, { uploaded: true }, { uploaded: true })), true);
  // its PDF uploaded first: the attachments still wait, and Gmail keeps it
  assert.equal(waiting(mail({ made: true, uploaded: true }, {}, {})), 2);
  assert.equal(finished(mail({ made: true, uploaded: true }, {}, {})), false);
  // an email with no attachments: waits to be made into a PDF, and goes once that's uploaded
  const lone = (email) => ({ source: 'gmail', parts: [{ id: 'email', kind: 'email', ...email }] });
  assert.equal(waiting(lone({})), 1);
  assert.equal(finished(lone({})), false);
  assert.equal(waiting(lone({ made: true })), 1);
  assert.equal(finished(lone({ made: true, uploaded: true })), true);
  // a scan: one row, and done once it's uploaded
  assert.equal(waiting({ source: 'scan', parts: [{ id: 'file', kind: 'pdf' }] }), 1);
  assert.equal(finished({ source: 'scan', parts: [{ id: 'file', kind: 'pdf' }] }), true);
});

test('Gotenberg dropping the connection: tried once more, then explained', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inbox-'));
  await fs.writeFile(path.join(root, 'photo.jpg'), 'JPEGDATA');
  let drops = 1;
  const gotenberg = await fakeServer((req, res) => {
    if (req.url === '/health') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ status: 'up' })); }
    if (drops-- > 0) return req.socket.destroy();
    res.setHeader('content-type', 'application/pdf'); res.end('%PDF-1.7 made');
  });
  try {
    const inbox = createInbox({ scans: { folder: root }, gotenberg: { url: gotenberg.url }, dataDir: path.join(root, 'data') });
    const [photo] = (await inbox.list()).items;
    // dropped once: the second go works
    assert.equal((await inbox.makePdf(photo.id, 'file')).ok, true);
    // dropped every time: Gotenberg's up, so it says it dropped the job
    drops = 99;
    await assert.rejects(inbox.makePdf(photo.id, 'file'), /dropped the connection.*memory/);
  } finally {
    gotenberg.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('online pictures are fetched and put in for the PDF; home-network ones are not', async () => {
  const { inlineImages, isPrivate } = await import('../server/integrations/inline-images.js');
  const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex');
  const pics = await fakeServer((req, res) => {
    if (req.url.startsWith('/a.png')) { res.setHeader('content-type', 'image/png'); return res.end(PNG); }
    if (req.url === '/sniff') { res.setHeader('content-type', 'application/octet-stream'); return res.end(Buffer.from('ffd8ffe000', 'hex')); }
    if (req.url === '/page') { res.setHeader('content-type', 'text/html'); return res.end('<html></html>'); }
    res.statusCode = 404; res.end();
  });
  try {
    const html = `<img src="${pics.url}/a.png?x=1&amp;y=2" loading="lazy" srcset="${pics.url}/big.png 2x">`
      + `<td background='${pics.url}/sniff'></td><div style="background:url(&quot;${pics.url}/a.png?x=1&amp;y=2&quot;)"></div>`
      + `<img src="${pics.url}/missing.png"><img src="${pics.url}/page"><img src="data:image/gif;base64,R0lG">`;
    const r = await inlineImages(html, { allowPrivate: true });
    assert.equal(r.fetched, 2); // a.png (once, used twice) and the sniffed JPEG
    assert.equal(r.found, 4);
    assert.deepEqual(r.failed.map((f) => f.why).sort(), ['HTTP 404', 'not a picture (text/html)']);
    assert.doesNotMatch(r.html, /loading=|srcset=/);
    assert.match(r.html, /<img src="data:image\/png;base64,/);
    assert.match(r.html, /background='data:image\/jpeg;base64,/);
    assert.match(r.html, /url\(&quot;data:image\/png;base64,[^&]+&quot;\)/);
    assert.match(r.html, /missing\.png/); // left as it was
    assert.equal(pics.seen.filter((x) => x.url.startsWith('/a.png')).length, 1);
    assert.equal(pics.seen.find((x) => x.url.startsWith('/a.png')).url, '/a.png?x=1&y=2');

    // without allowPrivate, a picture on the home network isn't fetched
    const before = pics.seen.length;
    const r2 = await inlineImages(`<img src="${pics.url}/a.png">`);
    assert.equal(r2.fetched, 0);
    assert.equal(r2.failed[0].why, 'on the home network');
    assert.equal(pics.seen.length, before);
    for (const ip of ['192.168.10.80', '10.0.0.1', '127.0.0.1', '172.20.1.1', '169.254.1.1', '::1', 'fd00::1', '::ffff:192.168.1.1']) assert.equal(isPrivate(ip), true, ip);
    for (const ip of ['142.250.180.4', '172.32.0.1', '2a00:1450::1']) assert.equal(isPrivate(ip), false, ip);
  } finally {
    pics.close();
  }
});

test('a picture that redirects is followed', async () => {
  const { inlineImages } = await import('../server/integrations/inline-images.js');
  const pics = await fakeServer((req, res) => {
    if (req.url === '/r') { res.statusCode = 302; res.setHeader('location', '/p.gif'); return res.end(); }
    res.setHeader('content-type', 'image/gif'); res.end('GIF89a');
  });
  try {
    const r = await inlineImages(`<img src="${pics.url}/r">`, { allowPrivate: true });
    assert.equal(r.fetched, 1);
    assert.match(r.html, /data:image\/gif;base64,/);
  } finally { pics.close(); }
});

test('pictures written without quotes, or starting //, are found too', async () => {
  const { inlineImages } = await import('../server/integrations/inline-images.js');
  const pics = await fakeServer((req, res) => { res.setHeader('content-type', 'image/gif'); res.end('GIF89a'); });
  try {
    const host = pics.url.replace(/^http:/, '');
    const r = await inlineImages(`<img src=${pics.url}/a.gif width=10><img SRC="${host}/b.gif">`, { allowPrivate: true });
    assert.equal(r.found, 2);
    // (// is taken as https, which this test server doesn't speak: found, but not fetched)
    assert.equal(r.fetched, 1);
    assert.match(r.html, /<img src="data:image\/gif;base64,[^"]+" width=10>/);
  } finally { pics.close(); }
});

test('a PDFs-only email (PaperlessPDF, or the password-protected label): just its PDFs, and it goes once they do', () => {
  const pdfOnly = (a, b) => ({ source: 'gmail', pdfOnly: true, parts: [{ id: 'p2', kind: 'pdf', ...a }, { id: 'p3', kind: 'pdf', ...b }] });
  assert.equal(waiting(pdfOnly({}, {})), 2);
  assert.equal(finished(pdfOnly({ uploaded: true }, {})), false);
  assert.equal(finished(pdfOnly({ uploaded: true }, { skipped: true })), true);
  // one with no PDF: the email, waiting to be deleted (never gone by itself)
  const none = { source: 'gmail', pdfOnly: true, noPdf: true, parts: [{ id: 'email', kind: 'email' }] };
  assert.equal(waiting(none), 1);
  assert.equal(finished(none), false);
});

test('a .eml file in the scans folder is an email: its PDF uploaded, then the file deleted', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inbox-'));
  const scans = path.join(root, 'scans');
  await fs.mkdir(scans);
  const pdf = Buffer.from('%PDF-1.4 the invoice').toString('base64');
  const gif = Buffer.from('GIF89a inline').toString('base64');
  await fs.writeFile(path.join(scans, 'order.eml'), [
    'From: Shop <shop@example.com>', 'To: me@example.com', 'Subject: Your order', 'Date: Tue, 15 Dec 2026 10:00:00 +0000',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B1"', '',
    '--B1', 'Content-Type: multipart/related; boundary="B2"', '',
    '--B2', 'Content-Type: text/html; charset=utf-8', '', '<p>Thanks <img src="cid:logo1"></p>',
    '--B2', 'Content-Type: image/gif', 'Content-ID: <logo1>', 'Content-Disposition: inline', 'Content-Transfer-Encoding: base64', '', gif,
    '--B2--',
    '--B1', 'Content-Type: application/pdf; name="invoice.pdf"', 'Content-Disposition: attachment; filename="invoice.pdf"', 'Content-Transfer-Encoding: base64', '', pdf,
    '--B1--', '',
  ].join('\r\n'));
  const paperless = await fakeServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify('task-9')); });
  try {
    const inbox = createInbox({ scans: { folder: scans }, paperless: { url: paperless.url, token: 'T' }, dataDir: path.join(root, 'data') });
    const { items } = await inbox.list();
    assert.equal(items.length, 1);
    const [it] = items;
    assert.equal(it.source, 'eml');
    assert.equal(it.title, 'Your order');
    assert.equal(it.from, 'Shop');
    // the email and its PDF; not the picture inside it
    assert.deepEqual(it.parts.map((p) => [p.kind, p.name]), [['email', 'Your order'], ['pdf', 'invoice.pdf']]);
    assert.match((await inbox.preview(it.id)).html, /Thanks <img src="data:image\/gif;base64,/);
    assert.equal((await inbox.pdf(it.id, it.parts[1].id)).toString(), '%PDF-1.4 the invoice');
    // its only attachment uploaded, the email never made into a PDF: the file goes
    const r = await inbox.upload(it.id, it.parts[1].id);
    assert.equal(r.gone, true);
    await assert.rejects(fs.stat(path.join(scans, 'order.eml')));
  } finally {
    paperless.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
