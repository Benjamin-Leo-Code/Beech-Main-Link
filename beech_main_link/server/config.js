import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

/** Running as a Home Assistant add-on – the Supervisor injects this token. */
export const ADDON = Boolean(process.env.SUPERVISOR_TOKEN);

const OPTIONS_PATH = process.env.LINK_OPTIONS || '/data/options.json';
// Optional advanced config: /addon_configs/<slug>/config.yaml on the HA host (mounted at /config).
const CONFIG_PATH = path.resolve(process.env.LINK_CONFIG || (ADDON ? '/config/config.yaml' : 'config.yaml'));
// Home Assistant's own config folder (mapped in as homeassistant_config).
const HA_CONFIG_DIR = path.resolve(process.env.LINK_HA_CONFIG || (ADDON ? '/homeassistant' : 'ha-config'));

/** Replace ${VAR} and ${VAR:-default} with environment values, recursively. */
function interpolate(value) {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Za-z0-9_]+)(?::-([^}]*))?\}/g, (_, name, fallback) => process.env[name] ?? fallback ?? '');
  }
  if (Array.isArray(value)) return value.map(interpolate);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v)]));
  }
  return value;
}

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return {}; } };
const readYaml = (p) => { try { return YAML.parse(fs.readFileSync(p, 'utf8')) || {}; } catch { return {}; } };
const trimSlash = (u) => (u ? String(u).replace(/\/+$/, '') : u);
const blank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
/** First non-blank value. */
const pick = (...vals) => vals.find((v) => !blank(v));

export { HA_CONFIG_DIR };

/**
 * A folder in Home Assistant's config folder, written the way Home Assistant users see it:
 * /config/beech-main-link and beech-main-link mean the same folder. It has to be inside Home
 * Assistant's config folder, and not be the whole of it, nor in www (which anyone can read).
 */
export function haFolder(value) {
  let v = String(value || '').trim().replace(/\\/g, '/');
  if (!v) return null;
  v = v.replace(/^\/(config|homeassistant)(\/|$)/, '').replace(/^\/+/, '');
  const dir = path.resolve(HA_CONFIG_DIR, v);
  if (!dir.startsWith(HA_CONFIG_DIR + path.sep)) return null;
  const inside = path.relative(HA_CONFIG_DIR, dir).split(path.sep)[0];
  if (inside === 'www') return null;
  return dir;
}

/** Frame shape as width:height (e.g. 238:162 or 3:2) or a single ratio (1.47). */
function aspectOf(value, fallback = 238 / 162) {
  const m = String(value || '').trim().match(/^(\d+(?:\.\d+)?)\s*(?:[:x×/]\s*(\d+(?:\.\d+)?))?$/i);
  const r = m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : NaN;
  return r > 0.2 && r < 5 ? r : fallback;
}

/** Flat add-on `links` option (each with an optional group) → grouped links. */
function groupLinks(flat = []) {
  const groups = new Map();
  for (const { group, ...l } of flat) {
    const g = group || 'Links';
    groups.set(g, [...(groups.get(g) || []), l]);
  }
  return [...groups].map(([name, items]) => ({ name, items }));
}

export function loadConfig() {
  const o = readJson(OPTIONS_PATH);          // add-on options page
  const y = interpolate(readYaml(CONFIG_PATH)); // optional config.yaml
  const unraidUrl = trimSlash(pick(o.unraid_url, y.unraid?.url));
  const unifiUrl = trimSlash(pick(o.unifi_url, y.unifi?.url));

  // Inside HA we talk to Core through the Supervisor proxy with the injected token.
  const haUrl = ADDON ? 'http://supervisor/core' : trimSlash(y.homeassistant?.url);
  const haToken = ADDON ? process.env.SUPERVISOR_TOKEN : y.homeassistant?.token;

  return {
    addon: ADDON,
    // The one private folder for the sites' data (README, "The data folder"). In demo mode, a
    // folder of its own beside the add-on, started afresh.
    dataDir: process.env.LINK_DEMO === '1' ? path.resolve('demo-data')
      : process.env.LINK_DATA_FOLDER ? path.resolve(process.env.LINK_DATA_FOLDER)
        : haFolder(pick(o.data_folder, y.data_folder) || '/config/beech-main-link'),
    port: Number(process.env.PORT || (ADDON ? 8099 : 8484)),
    demo: process.env.LINK_DEMO === '1',
    unraid: unraidUrl ? {
      url: unraidUrl,
      webUrl: trimSlash(pick(o.unraid_web_url, y.unraid?.webUrl, unraidUrl)),
      apiKey: pick(o.unraid_api_key, y.unraid?.apiKey) || '',
      insecure: y.unraid?.insecure !== false,
      // Address used to turn Unraid "WebUI" templates into links
      hostAddress: pick(o.unraid_host_address, y.unraid?.hostAddress) || new URL(unraidUrl).hostname,
      favourites: pick(o.favourite_containers, y.unraid?.favourites) || [],
      hide: pick(o.hidden_containers, y.unraid?.hide) || [],
      urls: y.unraid?.urls || {},
    } : null,
    homeassistant: haUrl && haToken ? {
      url: haUrl,
      token: haToken,
      vmName: pick(o.ha_vm_name, y.homeassistant?.vmName) || 'Home Assistant',
      lowBattery: Number(pick(o.low_battery, y.homeassistant?.lowBattery) ?? 20),
      hide: pick(o.hidden_entities, y.homeassistant?.hide) || [],
      insecure: true,
    } : null,
    unifi: unifiUrl ? {
      url: unifiUrl,
      webUrl: trimSlash(pick(y.unifi?.webUrl, unifiUrl)),
      apiKey: pick(o.unifi_api_key, y.unifi?.apiKey) || '',
      site: pick(o.unifi_site, y.unifi?.site) || 'default',
      apiBase: trimSlash(pick(o.unifi_api_base, y.unifi?.apiBase) || '/proxy/network/integration/v1'),
      insecure: y.unifi?.insecure !== false,
    } : null,
    // Persona's National Trust map (integrations/national-trust.js): its Google My Maps feed, if not the usual one
    nationalTrust: { feed: pick(o.national_trust_feed, y.nationalTrust?.feed) || null },
    // The BeechHut Inbox (integrations/inbox.js): a Gmail label read over IMAP with an app password,
    // a folder of scans, Gotenberg for making PDFs, and Paperless-ngx to upload them to. Each part
    // is off until it's filled in.
    inbox: {
      gmail: pick(o.gmail_address, y.inbox?.gmail?.address) && pick(o.gmail_app_password, y.inbox?.gmail?.appPassword) ? {
        user: String(pick(o.gmail_address, y.inbox?.gmail?.address)).trim(),
        password: String(pick(o.gmail_app_password, y.inbox?.gmail?.appPassword)).replace(/\s+/g, ''),
        label: pick(o.gmail_label, y.inbox?.gmail?.label) || 'Paperless',
        // a label whose emails are only for their PDF attachments (the email itself not offered);
        // PaperlessPDF unless it's been changed (or emptied: off)
        pdfLabel: String((o.gmail_pdf_label ?? y.inbox?.gmail?.pdfLabel ?? 'PaperlessPDF') || '').trim() || null,
        // a second label, for emails with password-protected PDFs (payslips, say): its PDFs are
        // unlocked with this password, and shown and uploaded without it
        locked: pick(o.gmail_locked_label, y.inbox?.gmail?.lockedLabel) && pick(o.gmail_locked_password, y.inbox?.gmail?.lockedPassword) ? {
          label: String(pick(o.gmail_locked_label, y.inbox?.gmail?.lockedLabel)).trim(),
          password: String(pick(o.gmail_locked_password, y.inbox?.gmail?.lockedPassword)),
        } : null,
      } : null,
      scans: pick(o.scans_folder, y.inbox?.scansFolder) ? { folder: path.resolve(String(pick(o.scans_folder, y.inbox?.scansFolder))) } : null,
      gotenberg: pick(o.gotenberg_url, y.inbox?.gotenbergUrl) ? { url: trimSlash(pick(o.gotenberg_url, y.inbox?.gotenbergUrl)) } : null,
      paperless: pick(o.paperless_url, y.inbox?.paperless?.url) && pick(o.paperless_token, y.inbox?.paperless?.token) ? {
        url: trimSlash(pick(o.paperless_url, y.inbox?.paperless?.url)),
        token: String(pick(o.paperless_token, y.inbox?.paperless?.token)).trim(),
      } : null,
    },
    // The photo frame's shape (its photos are in the data folder's photos/).
    photoFrame: { aspect: aspectOf(pick(o.photo_frame_shape, y.photo_frame?.shape)) },
    links: !blank(o.links) ? groupLinks(o.links) : Array.isArray(y.links) ? (y.links.some((l) => l?.url) ? groupLinks(y.links) : y.links) : [],
  };
}
