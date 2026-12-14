# Changelog

## 1.0.2
- **The notes are gone**: the BeechHut pages no longer have a Notes page, so the add-on no longer keeps (or backs up) house notes. A `notes` folder left in the data folder from before isn't used; it can be deleted.
- The overview only works out what needs attention now (the BeechHut overview no longer shows the Unraid, containers, Home Assistant and network summaries), and points it at the new **Unraid** page (containers and the server together).

## 1.0.1
- Removed what nothing uses any more: the **Title** and **Subtitle** settings (anything saved in them is ignored), and code left over from before Beech Cottage's Home page used its own connection to Home Assistant. Nothing changes for the sites.

## 1.0.0
- First version, taking over from the BeechHut add-on (0.18.1): everything it did for Beech Cottage's BeechHut pages (Unraid, UniFi, Home Assistant for the overview, the notes and the photo frame's photos), plus **the private data folder** (`/config/beech-main-link`) for Beech Cottage's and Worksite's records, which the sites read and write through it.
- On its first start it copies the data in from where it used to be (`www/beech-cottage-data`, `www/worksite-data`, `beech-cottage-private`), leaving the originals; its own page lists what it copied and what to delete.
- The notes and the photos are in the data folder too, so they're in Home Assistant's backups and survive the add-on being reinstalled.
