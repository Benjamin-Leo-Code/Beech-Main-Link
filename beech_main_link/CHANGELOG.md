# Changelog

## 1.9.0
- **Persona's location history and National Trust map are Topos's now** (Beech Cottage's new topos.html; Persona's kept for something else). Their folders move from `persona/` to `topos/` in the data folder, once, on the first start: `persona/location/` to `topos/location/` and `persona/national-trust/` to `topos/national-trust/`. Nothing's moved over anything already in `topos/`, and `persona/` goes if that leaves it empty. **Update Beech Cottage to 2026.12.29.4 at the same time**: before then, its Persona looks for the history in `persona/`.

## 1.8.2
- **A badge photo uploaded as a PNG is kept as one**, so a cut-out badge stays see-through on Persona's National Trust map. Needs Beech Cottage 2026.12.29.3 or later.

## 1.8.1
- **No badge** on Persona's National Trust map: a visited place can be marked as having no badge got (out of stock, say), kept with the place. Needs Beech Cottage 2026.12.29.2 or later.

## 1.8.0
- **Custom places, badges and stamps on Persona's National Trust map.** Places not on Google's map can be added; they're kept through syncs, and can be changed or deleted. A badge photo can be uploaded where the map has none, one per place. Stamp photos can be uploaded, any number per place, kept in the data folder's `persona/national-trust/stamps/`. Needs Beech Cottage 2026.12.29.1 or later.

## 1.7.1
- **Planned visits on Persona's National Trust map**: the family calendar's events added on the map are kept here, beside the links (`links.json`). Needs Beech Cottage 2026.12.28.2 or later.

## 1.7.0
- **Persona's National Trust map.** The places with a National Trust badge, synced with their Google My Maps map each time Persona's National Trust tab is opened. Only ever added to: places gone from Google's map are kept, marked as gone. Their badge photos are downloaded into the data folder and served from here. The links between them and places in the location history are kept here too. New, optional option: **National Trust map's feed**. Needs Beech Cottage 2026.12.27.1 or later.

## 1.6.2
- **Batteries: one row per device.** A device with more than one battery entity (a percentage and a "low" sensor, say) was listed once for each; now it's listed once (its percentage if it has one, else Low, else Unavailable).
- **Devices told apart by Home Assistant's device id**, not their names, so a flat battery's device has its other unavailable things kept off Unavailable even when another device has the same name (one paired again, say).

## 1.6.1
- **No more doubles in Needs attention**: a device listed under Batteries because its battery's unavailable (often a flat one) no longer has its other unavailable things listed again under Unavailable.

## 1.6.0
- **Emails saved as .eml files in the scans folder** are read as emails: shown as Gmail's are, their PDFs and pictures uploaded, and the email made into a PDF if wanted, the same rules as the Paperless label's. Once one's done (or deleted), its .eml file is deleted. BeechHut 2026.12.16.10 or later lists them under **Emails**.

## 1.5.0
- **A Gmail label for PDFs only** (`PaperlessPDF`, new option **Gmail label for PDFs only**): its emails offer only their PDF attachments, not the email itself, and go to Gmail's Bin once those are all uploaded or removed. The **password-protected label's emails now work the same way.** An email on either with no PDF shows as itself, to be deleted. Make the label in Gmail first: until it exists the Inbox says it can't find it (or empty the option to turn it off). BeechHut 2026.12.16.8 or later lists these in a section of their own.

## 1.4.1
- **More of an email's pictures are found for its PDF**: ones written without quotes, and ones whose address starts `//`.
- **Make PDF says how the pictures went**: how many it found and put in, and for any it couldn't fetch, the site and why (HTTP 403, took too long, not a picture…). The same goes in the add-on's log. BeechHut 2026.12.16.7 or later shows it.

## 1.4.0
- **An email goes once its attachments are uploaded, unless it's been made into a PDF.** An email isn't uploaded itself any more: Make PDF makes it into a PDF, which BeechHut lists under the email like an attachment, to upload (or remove, which throws it away). Once an email's attachments are all uploaded or removed it goes to Gmail's Bin, unless its PDF is still waiting; an email with no attachments goes once its PDF's uploaded. The Inbox count counts what's actually waiting. Needs BeechHut 2026.12.16.6 or later.

## 1.3.3
- **An email's pictures now appear in its PDF.** The add-on fetches the pictures an email loads from the internet and puts them into the page before Gotenberg prints it, so they're there even if Gotenberg can't reach the internet itself, and lazy-loaded ones aren't skipped. Pictures at home-network addresses aren't fetched. A PDF already made without its pictures can be made again: **Back to the email**, then **Make PDF**.

## 1.3.2
- When Gotenberg cuts the connection off before it's even asked anything, Make PDF now says so, rather than suggesting the address is wrong.

## 1.3.1
- **Make PDF copes better when Gotenberg drops the connection** (*ECONNRESET*): it tries once more, and if that fails too, asks Gotenberg's health check why and says what to do (wrong address, container down, Chrome down, or Gotenberg restarting mid-job, usually short of memory).

## 1.3.0
- **The Inbox lists an email and its attachments separately.** Each attachment is uploaded, or removed from the list, on its own; the email goes to Gmail's Bin once it and all its attachments are dealt with, or when it's deleted (taking any attachments not yet uploaded with it). The Inbox count now counts each waiting email and attachment. Needs BeechHut 2026.12.16.5 or later.

## 1.2.0
- The Inbox can read a **second Gmail label for password-protected PDFs** (payslips, say): its emails' PDFs are unlocked with the password set in the options, then shown and uploaded to Paperless without it. New options: **Gmail label for password-protected PDFs** and **Password for that label's PDFs** (both off until filled in). The add-on now includes qpdf to do the unlocking.

## 1.1.0
- **BeechHut's Inbox**: documents from a Gmail label (read over IMAP with an app password) and a folder of scans, made into PDFs with Gotenberg where they aren't already, and uploaded to Paperless-ngx through its API. After an upload the email goes to Gmail's Bin (the scan's deleted); Dismiss does the same without uploading. New options: Gmail address, app password and label, scans folder, Gotenberg address, Paperless address and API token (all off until filled in). See **Inbox** in the documentation.
- The add-on can now see Home Assistant's `/share` folder (for the scans share).
- The overview's Needs attention says how many documents are waiting in the Inbox.

## 1.0.2
- **The notes are gone**: the BeechHut pages no longer have a Notes page, so the add-on no longer keeps (or backs up) house notes. A `notes` folder left in the data folder from before isn't used; it can be deleted.
- The overview only works out what needs attention now (the BeechHut overview no longer shows the Unraid, containers, Home Assistant and network summaries), and points it at the new **Unraid** page (containers and the server together).

## 1.0.1
- Removed what nothing uses any more: the **Title** and **Subtitle** settings (anything saved in them is ignored), and code left over from before Beech Cottage's Home page used its own connection to Home Assistant. Nothing changes for the sites.

## 1.0.0
- First version, taking over from the BeechHut add-on (0.18.1): everything it did for Beech Cottage's BeechHut pages (Unraid, UniFi, Home Assistant for the overview, the notes and the photo frame's photos), plus **the private data folder** (`/config/beech-main-link`) for Beech Cottage's and Worksite's records, which the sites read and write through it.
- On its first start it copies the data in from where it used to be (`www/beech-cottage-data`, `www/worksite-data`, `beech-cottage-private`), leaving the originals; its own page lists what it copied and what to delete.
- The notes and the photos are in the data folder too, so they're in Home Assistant's backups and survive the add-on being reinstalled.
