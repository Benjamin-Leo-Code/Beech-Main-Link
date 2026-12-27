# Beech Main Link

The Home Assistant add-on behind [Beech Cottage's dashboard](https://github.com/Benjamin-Leo-Code/Beech-Cottage-Home-Assistant-Frontend) and [Worksite](https://github.com/Benjamin-Leo-Code/Worksite). It has two jobs:

- **The BeechHut pages' work.** BeechHut, the house's admin console, is part of the dashboard (`hut.html`, opened from the hut on the main screen's wall). This add-on reads Unraid, UniFi and Home Assistant for it, does what its buttons ask, keeps the photo frame's photos, and fills BeechHut's Inbox (Gmail and scans to Paperless-ngx).
- **The private data folder.** Both sites keep their records (settings, work clockings, Persona's location history, photos, the All Done picture) in one folder in Home Assistant's config folder, `/config/beech-main-link/`, outside `www`, and read and write them through this add-on, so only a signed-in Home Assistant administrator can reach them.

It took over from the BeechHut add-on, whose name was too easily confused with the BeechHut pages.

## Install

1. In Home Assistant: **Settings → Add-ons → Add-on Store → ⋮ → Repositories**, add `https://github.com/Benjamin-Leo-Code/Beech-Main-Link`.
2. Install **Beech Main Link** (the first build takes a few minutes).
3. **Configuration tab:** the data folder (leave it as `/config/beech-main-link`), and your Unraid and UniFi addresses and API keys (copy them from BeechHut's Configuration tab), links and the rest, as BeechHut had them.
4. **Info tab:** start it, and leave **Show in sidebar** off. **Open web UI** shows what it copied into the data folder on its first start.
5. Update Beech Cottage's dashboard and Worksite (each one's **Update**).
6. Check the sites, then delete the old copies the add-on's page lists (the ones in `www` can be read without signing in), uninstall the BeechHut add-on, and remove the `allowlist_external_dirs` entries and File notify entities the sites used to write with (each site's README says which).

The add-on's **Documentation** tab has the details: the data folder, what's in it, and the requests the sites make.

## Development

```sh
cd beech_main_link
npm install
npm run dev:demo     # sample data and a demo data folder of its own → http://localhost:8484/api/…
```

Demo mode (`LINK_DEMO=1`) swaps every integration for in-memory sample data, and uses `beech_main_link/demo-data/` (started afresh) as the data folder. Outside Home Assistant, settings are read from `beech_main_link/config.yaml` (see `config.example.yaml`), including `homeassistant: { url, token }`; Home Assistant's config folder is `ha-config/` (`LINK_HA_CONFIG`), and `LINK_DATA_FOLDER` sets the data folder directly.

### Layout

```
repository.yaml            makes this repo an HA add-on repository
beech_main_link/           the add-on
  config.yaml              add-on manifest + Configuration tab schema
  translations/en.yaml     labels for the Configuration tab
  DOCS.md                  the add-on's Documentation tab
  Dockerfile               built by the HA Supervisor
  server/                  Fastify (Node 22)
    index.js               the requests, and the add-on's own page
    config.js              reads the add-on options and optional config.yaml
    store.js               the general file store (the data folder)
    import.js              the first start's copy from the old places
    overview.js            builds the "Needs attention" list
    integrations/          unraid (GraphQL, incl. containers) · homeassistant · unifi · links · photos · inbox (Gmail, scans, Gotenberg, Paperless) · national-trust (Persona's National Trust map: its feed, photos and links) · inline-images (an email's pictures, for its PDF)
```

### How it fits into Home Assistant

- **Ingress:** HA serves the add-on under `/api/hassio_ingress/<token>/`. A site starts an ingress session (as an administrator) and calls `<ingress>/api/…` from the same origin, with HA's session cookie. On the ingress port (8099) the server rejects any connection that doesn't come from the Supervisor's ingress proxy.
- **Home Assistant API:** reached through `http://supervisor/core` with the injected `SUPERVISOR_TOKEN` (`homeassistant_api: true`), read only, for the overview.
- **Storage:** everything is in the data folder in HA's config folder, mapped in at `/homeassistant` (`homeassistant_config`), so it's in HA's backups and survives a reinstall. The add-on's own `/data` only holds its options.
- **Unraid:** the GraphQL schema has changed between 7.x releases. Each section is queried separately, with fallbacks, so a missing field only blanks one card.
