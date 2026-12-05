# Beech Main Link

The add-on behind Beech Cottage's dashboard and Worksite. It does two jobs:

- **The BeechHut pages' work.** BeechHut is the house's admin console, part of Beech Cottage's dashboard (tap the hut on the main screen's wall). The add-on reads Unraid, UniFi and Home Assistant for it, does what its buttons ask (restart containers, reboot VMs, restart UniFi devices), keeps the house notes and the photo frame's photos.
- **The private data folder.** Beech Cottage's and Worksite's own records (settings, work clockings, Persona's location history, the photo frame's photos, the All Done picture) are kept in one folder that only Home Assistant administrators can reach, and the sites read and write them through this add-on.

It has no pages for everyday use: its own page (the Info tab's **Open web UI**) just shows where the data folder is and what was copied into it. Leave **Show in sidebar** off.

Home Assistant itself works automatically: no token is needed. Unraid and UniFi each need an API key.

## The data folder

**Data folder** on the Configuration tab: `/config/beech-main-link` unless you change it. It must be inside Home Assistant's config folder and not in `www` (anything in `www` can be read without signing in). Being in the config folder, it's in Home Assistant's backups, and you can open it with the File editor, Samba or Studio Code Server. It survives the add-on being uninstalled.

| In the folder | What it is | Whose |
| --- | --- | --- |
| `beech/settings.log` | The dashboard's settings | Beech Cottage |
| `beech/all-done.png` | The All Done frame's picture | Beech Cottage |
| `photos/` | The photo frame's photos | Beech Cottage (and the Photos page) |
| `persona/location/visits.yaml`, `edits.yaml` | Persona's location history and its fixes | Beech Cottage |
| `worksite/clockings.csv`, `worksite/settings.log` | The work clockings and Worksite's settings | Worksite |
| `notes/notes.json` | The house notes | The BeechHut pages |

**On its first start** the add-on copies the data in from where it used to be (`/config/www/beech-cottage-data/`, `/config/www/worksite-data/` and `/config/beech-cottage-private/`), leaving the originals where they are. Its own page lists what it copied, what was already there and what it didn't find. Once you've checked the sites, **delete the old copies**, especially the ones in `www`: they can be read by anyone who can reach Home Assistant. **Copy again** on that page copies anything still missing (for example a file you've only just put back), never replacing what's there.

The BeechHut pages bring the notes over from the BeechHut add-on themselves, once, the first time they open with both add-ons installed. After that BeechHut can be uninstalled.

### How the sites reach it

Through Home Assistant's ingress, as Home Assistant's own sidebar opens an add-on, so only a Home Assistant **administrator** can. Each site starts an ingress session, then:

| Request | Does |
| --- | --- |
| `GET api/files/<path>` | The file |
| `PUT api/files/<path>` | Replaces the whole file with the request's body |
| `POST api/files/<path>` | Adds the body (text) to the end, on a line of its own |
| `DELETE api/files/<path>` | Deletes the file |
| `GET api/list/<folder>` | What's in a folder (`api/list` for the top) |

Paths are inside the data folder only: letters, numbers, spaces and `._()+-`, at most six folders deep, nothing starting with a dot. Files are written whole (beside the old one, then swapped in), and additions to one file are made one after another, so they never mix.

### Unraid (containers, VMs, array)

1. In Unraid go to **Settings → Management Access → API Keys** and create a key. The *admin* role is simplest. At minimum the key needs read access plus Docker and VM control.
2. Set **Unraid address** to how Home Assistant reaches Unraid, e.g. `http://192.168.1.10`.
3. Paste the key into **Unraid API key**.

This needs Unraid 7.x, which has the API built in. The Unraid API doesn't provide container logs, so those aren't shown. Use the **Unraid Docker** button on the Containers page for them.

### UniFi (network)

1. In UniFi Network go to **Settings → Control Plane → Integrations** and create an API key.
2. Set **UniFi address** to your gateway, e.g. `https://192.168.1.1`, and paste the key.

This needs UniFi Network 9 or later. If you run the UniFi Network Application yourself rather than on a UniFi console, point the address at it. You may also need to set **UniFi API path**.

### Links

Add your own links under **Links**. They appear in the apps bar on the overview, after the running containers. Each one has a name and a URL, plus these optional fields:

| Field | What it does |
| --- | --- |
| `icon` | A name from [dashboardicons.com](https://dashboardicons.com) (e.g. `plex`) or an image URL |
| `pinned` | Puts the link at the front of the apps bar, alongside your favourite containers |
| `check` | Set to `false` to skip the up/down check. Links that don't respond get a red dot in the apps bar and show in Needs attention |

Links are checked whenever the overview loads (at most every 30 seconds) and every minute while it's open.

Example in YAML mode:

```yaml
links:
  - name: Unraid
    url: http://tower.local
    icon: unraid
    pinned: true
  - name: Bin collections
    url: https://www.gov.uk/rubbish-collection-day
    check: false
```

### Other options

| Option | What it does |
| --- | --- |
| Favourite containers | Container names to show first in the apps bar on the overview |
| Hidden containers / Hidden entities | Things to leave out. For entities, end with `*` to match a prefix (e.g. `sensor.sun_*`) |
| Home Assistant VM name | The name of this VM in Unraid, so the overview can show it |
| Low battery threshold | Battery sensors at or below this % are flagged |

### Photo frame

Beech Cottage's **Photos** page (tap the photo frame on the main screen's wall) adds photos to the frame, each cropped to its exact shape, and re-crops or deletes the ones already there. They're kept in the data folder's `photos/`, and the frame shows them through this add-on, so they can't be seen without signing in.

| Option | What it does |
| --- | --- |
| Photo frame shape | The frame's width:height, e.g. `16:9` or `4:3`. Leave blank for `238:162` |

Each photo is saved as `YYYY-MM-DD-HHMMSS-<random>.jpg`, so the names sort newest first. To have them in Home Assistant's media browser too, point a `media_dirs` entry at the folder (e.g. `beech_photos: /config/beech-main-link/photos`).

### Advanced

For anything the Configuration tab doesn't cover, such as overriding a container's link or setting links in YAML, create `config.yaml` in this add-on's config folder: `/addon_configs/<id>_beech_main_link/` on the host, which the File editor or Studio Code Server add-on can reach. See `config.example.yaml` in the repository.

## Access and security

- It only accepts connections through Home Assistant (ingress), so it uses your HA login, and only **administrators** can open an ingress session, as it can stop containers, reboot VMs and read your data. Every device running Beech Cottage or Worksite has to be signed in as an administrator. If you can reach HA remotely, e.g. through Nabu Casa, the sites can reach it too.
- It can read and write Home Assistant's config folder, to keep the data folder and copy the old data in. Through its file requests it only ever touches the data folder.
- Because it runs inside Home Assistant, it's unavailable while HA is down or restarting, or while the add-on itself restarts (an update, say). Worksite keeps clockings made then on the device and sends them when it's back; the dashboard keeps its settings on the tablet the same way.
