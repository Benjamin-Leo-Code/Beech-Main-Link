# Beech Main Link

The add-on behind Beech Cottage's dashboard and Worksite. It does two jobs:

- **The BeechHut pages' work.** BeechHut is the house's admin console, part of Beech Cottage's dashboard (tap the hut on the main screen's wall). The add-on reads Unraid, UniFi and Home Assistant for it, does what its buttons ask (restart containers, reboot VMs, restart UniFi devices), keeps the photo frame's photos, and fills BeechHut's **Inbox** (documents on their way to Paperless-ngx, below).
- **The private data folder.** Beech Cottage's and Worksite's own records (settings, work clockings, Topos's location history, the photo frame's photos, the All Done picture) are kept in one folder that only Home Assistant administrators can reach, and the sites read and write them through this add-on.

It has no pages for everyday use: its own page (the Info tab's **Open web UI**) just shows where the data folder is and what was copied into it. Leave **Show in sidebar** off.

Home Assistant itself works automatically: no token is needed. Unraid and UniFi each need an API key.

## The data folder

**Data folder** on the Configuration tab: `/config/beech-main-link` unless you change it. It must be inside Home Assistant's config folder and not in `www` (anything in `www` can be read without signing in). Being in the config folder, it's in Home Assistant's backups, and you can open it with the File editor, Samba or Studio Code Server. It survives the add-on being uninstalled.

| In the folder | What it is | Whose |
| --- | --- | --- |
| `beech/settings.log` | The dashboard's settings | Beech Cottage |
| `beech/all-done.png` | The All Done frame's picture | Beech Cottage |
| `photos/` | The photo frame's photos | Beech Cottage (and the Photos page) |
| `topos/location/visits.yaml`, `edits.yaml` | Topos's location history and its fixes (in `persona/location/` before 1.9.0: moved on its first start) | Beech Cottage |
| `topos/national-trust/` | Topos's National Trust map: its places, badge and stamp photos, and links | Beech Cottage |
| `worksite/clockings.csv`, `worksite/settings.log` | The work clockings and Worksite's settings | Worksite |

**On its first start** the add-on copies the data in from where it used to be (`/config/www/beech-cottage-data/`, `/config/www/worksite-data/` and `/config/beech-cottage-private/`), leaving the originals where they are. Its own page lists what it copied, what was already there and what it didn't find. Once you've checked the sites, **delete the old copies**, especially the ones in `www`: they can be read by anyone who can reach Home Assistant. **Copy again** on that page copies anything still missing (for example a file you've only just put back), never replacing what's there.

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

### Inbox (documents to Paperless-ngx)

BeechHut's **Inbox** tab shows documents waiting to go to Paperless-ngx, from two places: the emails with a **Gmail label** (`Paperless`), and **scans** saved to a folder. An email shows as Gmail would show it; a PDF attachment or scan can be uploaded as it is, and an email itself (or a picture) is first made into a PDF with **Make PDF**, shown, and then uploaded. Only PDFs ever reach Paperless.

An email's attachments are listed under it, each uploaded (or removed from the list) on its own. An email isn't uploaded itself: **Make PDF** makes it into one, listed under it like an attachment and uploaded like any other PDF; several PDFs can be ticked and uploaded together. Once an email's attachments are all dealt with it goes to **Gmail's Bin** (Gmail deletes it for good after 30 days), unless it's been made into a PDF: then it waits for that to be uploaded too. An email with no attachments goes once its PDF's uploaded. Emails with the **PDFs-only label** (`PaperlessPDF`) or the password-protected label offer only their PDF attachments, not the email itself, and go once those are done; BeechHut lists them under **Direct** (and the scans under **Scans**). Emails saved as **.eml files** in the scans folder are listed under **Emails** with the Paperless label's, and dealt with the same way: once they're done (or deleted), the .eml file is deleted. A scan is **deleted** once uploaded. **Delete** bins an email (or deletes a scan) without uploading anything, whatever's left of it going too. Each part is off until it's filled in:

| Option | What it does |
| --- | --- |
| Gmail address, Gmail app password | The Gmail account, and an **app password** for it (Google Account → Security → 2-Step Verification → App passwords; it needs 2-Step Verification on). Not your normal password. It opens the whole mailbox, and like every option it's in Home Assistant's backups |
| Gmail label | The label whose emails turn up in the Inbox (`Paperless`) |
| Gmail label for PDFs only | A label (`PaperlessPDF`) whose emails show only their PDF attachments in the Inbox, not the email itself; the email goes to the Bin once they're all uploaded. Empty it to turn it off |
| Gmail label for password-protected PDFs, Password for that label's PDFs | A second label (say `Payslips`) for emails whose PDFs share a password: they're unlocked with it (by qpdf, in the add-on), then shown and uploaded to Paperless **without** the password. Leave empty if you don't need it |
| Scans folder | Where scans are saved, as this add-on sees it, e.g. `/share/scans` |
| Gotenberg address | Makes emails and pictures into PDFs, with a real Chrome, so they look as they do in Gmail, e.g. `http://192.168.1.10:3000` |
| Paperless address, Paperless API token | Where to upload, e.g. `http://192.168.1.10:8000`, and a token made in Paperless (your profile → API Auth Token) |

**Setting it up**

1. **Gotenberg**: on Unraid, add a container from the image `gotenberg/gotenberg:8`, with its port `3000` mapped; put its address in **Gotenberg address**. If Home Assistant is a VM on the same Unraid server and Make PDF says the connection was cut off (*ECONNRESET*) though Gotenberg opens in a browser, put the container on **Custom: br0** with its own IP address instead of **Bridge**, and use that address. If **Make PDF** says Gotenberg dropped the connection mid-job, look at its container's log: its Chrome is usually short of memory (don't cap the container below 1 GB).
2. **Paperless**: make an API token and put it, with Paperless's address, in the options.
3. **Gmail**: make the `Paperless` label, turn on 2-Step Verification, make an app password, and put the address and app password in the options. Give an email the label and it turns up in the Inbox. For payslips (or anything else with a shared PDF password), make a second label, say `Payslips`, and put it and the password in the options: its emails turn up in the Inbox too, marked with a padlock, and their PDFs open without asking.
4. **Scans**: make a share on Unraid (say `scans`) and have the Mac's scanning app (or the scanner) save to it. In Home Assistant, **Settings → System → Storage → Add network storage**, with **Usage: Share** and the name `scans`: it then appears to this add-on as `/share/scans`.

Pictures an email loads from the internet are left out of its preview (so senders' tracking can't tell it was opened). When the PDF's made, the add-on fetches them itself and puts them in, so Gotenberg doesn't need to reach the internet; it only fetches pictures on the internet, never addresses on your home network. The PDFs made wait in the data folder's `inbox/made/` until their document's gone; `inbox/state.json` remembers what's been uploaded.

### Topos's National Trust map

Topos's **National Trust** tab (Beech Cottage's topos.html) shows the places with a badge to collect, from the *National Trust Badges* Google My Maps map. Each time the tab's opened, the add-on reads that map's feed (the KML *network link*) and adds any new places. It's only ever added to: a place gone from Google's map is kept and marked as gone, and the tab shows it greyed out until it's removed there. After each sync the add-on downloads every badge photo it doesn't have yet, four at a time, and serves them to the page, so the page never fetches anything from Google.

Kept in the data folder's `topos/national-trust/` (in `persona/national-trust/` before 1.9.0: moved on its first start): `places.json` (the places, with when each was added or went), `photos/` (the badge photos: the map's, or one uploaded where it has none), `stamps/` (the stamp photos uploaded, a folder for each place) and `links.json` (which places in Topos's location history go with which places on the map, the visits planned there from the family calendar, and the suggestions turned down). Places added on the page (not on Google's map) are kept with the rest, and never marked gone. Until the first sync, the places are the map's as they were in December 2026.

| Option | What it's for |
|---|---|
| National Trust map's feed | Another Google My Maps feed (KML) to sync with; leave empty for the National Trust badges map |

### Advanced

For anything the Configuration tab doesn't cover, such as overriding a container's link or setting links in YAML, create `config.yaml` in this add-on's config folder: `/addon_configs/<id>_beech_main_link/` on the host, which the File editor or Studio Code Server add-on can reach. See `config.example.yaml` in the repository.

## Access and security

- It only accepts connections through Home Assistant (ingress), so it uses your HA login, and only **administrators** can open an ingress session, as it can stop containers, reboot VMs and read your data. Every device running Beech Cottage or Worksite has to be signed in as an administrator. If you can reach HA remotely, e.g. through Nabu Casa, the sites can reach it too.
- It can read and write Home Assistant's config folder, to keep the data folder and copy the old data in. Through its file requests it only ever touches the data folder.
- Because it runs inside Home Assistant, it's unavailable while HA is down or restarting, or while the add-on itself restarts (an update, say). Worksite keeps clockings made then on the device and sends them when it's back; the dashboard keeps its settings on the tablet the same way.
