/*
 * An email's online pictures, fetched by the add-on and put into the page as data, so the PDF
 * Gotenberg makes has them whether or not Gotenberg's Chrome can get out to the internet (or
 * would wait for them: lazy-loaded pictures never load when printing).
 *
 * Only http(s) addresses on the internet are fetched: an address on the home network (or one
 * that redirects to it) is left alone, so an email can't make the add-on fetch things from the
 * house. A picture that can't be fetched is left as it was.
 */
import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch } from 'undici';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL = 40 * 1024 * 1024;
const MAX_PICTURES = 150;
const TIMEOUT = 15000;
// some picture servers turn away anything that doesn't look like a browser
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** True for an address on the home network (or this machine), not the internet. */
export function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivate(v.slice(7));
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
}

// Every connection (redirects too) is checked as it's made, so a name can't point somewhere
// private after it's been looked up.
const publicOnly = new Agent({
  connect: {
    lookup(host, opts, cb) {
      dns.lookup(host, { ...opts, all: true }, (e, addrs) => {
        if (e) return cb(e);
        const ok = addrs.filter((a) => !isPrivate(a.address));
        if (!ok.length) return cb(Object.assign(new Error(`${host} is on the home network`), { code: 'EPRIVATE' }));
        if (opts.all) return cb(null, ok);
        cb(null, ok[0].address, ok[0].family);
      });
    },
  },
});

const decode = (s) => s.replace(/&amp;/gi, '&').replace(/&#0*38;/g, '&').replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'");

/** The picture's type, from what the server says or else from its first bytes. */
function typeOf(header, b) {
  const t = String(header || '').split(';')[0].trim().toLowerCase();
  if (/^image\/[a-z0-9.+-]+$/.test(t)) return t;
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.slice(0, 4).toString() === 'GIF8') return 'image/gif';
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(b.slice(0, 200).toString())) return 'image/svg+xml';
  return null;
}

const why = (reason) => Object.assign(new Error(reason), { why: reason });

async function fetchPicture(url, { dispatcher, budget }) {
  // redirects followed here, so each address is checked (one written as an IP skips the lookup)
  let res;
  const signal = AbortSignal.timeout(TIMEOUT);
  for (let hops = 0; ; hops++) {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw why('not a web address');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (dispatcher && net.isIP(host) && isPrivate(host)) throw why('on the home network');
    res = await fetch(u, { dispatcher, headers: { 'user-agent': UA, accept: 'image/avif,image/webp,image/png,image/*;q=0.8,*/*;q=0.5' }, signal, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      res.body?.cancel?.();
      if (hops >= 5) throw why('too many redirects');
      url = new URL(res.headers.get('location'), u).href;
      continue;
    }
    break;
  }
  if (!res.ok) { res.body?.cancel?.(); throw why(`HTTP ${res.status}`); }
  const chunks = [];
  let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > MAX_BYTES || n > budget.left) { res.body?.cancel?.(); throw why('too big'); }
    chunks.push(c);
  }
  const bytes = Buffer.concat(chunks);
  const type = typeOf(res.headers.get('content-type'), bytes);
  if (!type) throw why(`not a picture (${String(res.headers.get('content-type') || 'no type').split(';')[0]})`);
  budget.left -= n;
  return `data:${type};base64,${bytes.toString('base64')}`;
}

// The web address in an attribute or url(), as fetched: entities decoded, and one starting // given
// https.
const absolute = (u) => { const d = decode(u); return d.startsWith('//') ? `https:${d}` : d; };
// (why a fetch failed, put plainly)
function reasonOf(e) {
  if (e?.why) return e.why;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'took too long';
  const code = e?.cause?.code || e?.code;
  if (code === 'EPRIVATE') return 'on the home network';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'its address couldn’t be looked up';
  return code || e?.cause?.message || e?.message || 'failed';
}

/**
 * The page with its online pictures put in as data: <img src> (quoted or not), background="…",
 * CSS url(…), and srcset (dropped, so the src is used). Says how it went: `found`, `fetched`, and
 * for each that couldn't be, its site and why. `allowPrivate` is for tests only.
 */
export async function inlineImages(html, { allowPrivate = false } = {}) {
  const dispatcher = allowPrivate ? undefined : publicOnly;
  // lazy loading and srcset off: the picture in src is the one printed
  let page = html.replace(/\sloading\s*=\s*(["']?)lazy\1/gi, '').replace(/\ssrcset\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  const attr = /(<(?:img|input|td|table|body|th|div)\b[^>]*?\s(?:src|background)\s*=\s*)(["']?)((?:https?:)?\/\/[^"'\s>]+)\2/gi;
  const css = /url\(\s*(["']|&quot;|&#0?39;)?((?:https?:)?\/\/[^\s"')]+?)\1\s*\)/gi;
  const urls = new Set();
  for (const m of page.matchAll(attr)) urls.add(absolute(m[3]));
  for (const m of page.matchAll(css)) urls.add(absolute(m[2]));
  if (!urls.size) return { html: page, found: 0, fetched: 0, failed: [] };

  const list = [...urls].slice(0, MAX_PICTURES);
  const got = new Map();
  const failed = [];
  const budget = { left: MAX_TOTAL };
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(6, list.length) }, async () => {
    while (i < list.length) {
      const u = list[i++];
      try { got.set(u, await fetchPicture(u, { dispatcher, budget })); } catch (e) {
        let site = '';
        try { site = new URL(u).hostname; } catch { /* (not a web address) */ }
        failed.push({ site, why: reasonOf(e) });
      }
    }
  }));

  page = page.replace(attr, (all, pre, q, u) => (got.has(absolute(u)) ? `${pre}${q || '"'}${got.get(absolute(u))}${q || '"'}` : all));
  page = page.replace(css, (all, q, u) => (got.has(absolute(u)) ? `url(${q || ''}${got.get(absolute(u))}${q || ''})` : all));
  return { html: page, found: urls.size, fetched: got.size, failed };
}
