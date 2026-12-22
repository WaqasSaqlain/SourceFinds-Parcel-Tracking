# SourceFinds Parcel Tracker

One simple page to track several parcels at once: **DHL** (Benelux eCommerce) and **ASGYL**, the China tracker at `gdasgyl.com:8082`.

No account is needed. Your list is saved in your own browser.

## What it does

- Paste several tracking numbers, one per line.
- The page guesses the carrier from the number. You can also pick a carrier yourself.
- Each parcel gets its own card with a status, the latest message, the location when the carrier gives one, and the full scan history.
- Press **Refresh all** to check every parcel again.
- Parcels can be removed one by one, or the whole list can be cleared.
- An optional delivery postcode can give DHL more information.
- Chinese text from ASGYL is translated into English.

## How it works

```
Your browser                This app's server                  Carrier's public service
------------                ------------------                  ------------------------
Parcel cards   ──GET──▶     /api/track?number=…      ──HTTPS──▶  DHL / ASGYL
                            (normalises the answer)  ◀─────────  tracking data
               ◀─────────   one result shape
```

1. **`public/`** is the page you see: HTML, CSS and browser JavaScript.
2. **`public/app.js`** reads the form, saves the list in `localStorage`, calls `/api/track` for each number, and builds the cards.
3. **`/api/track`** is handled by `src/worker.js` on Cloudflare, or by `server.mjs` when you run it on your own computer. Both call `trackOne()` in `src/track.js`.
4. **`src/track.js`** does three jobs:
   - picks a carrier from the number shape,
   - asks that carrier's public tracking service,
   - turns the different answers into one result:

```json
{
  "number": "CT774481272DE",
  "carrier": "dhl-nl",
  "status": "pending",
  "statusDetail": "Shipment details received by DHL",
  "events": [{ "date": "2026-12-21T14:28:09+01:00", "description": "Shipment details received by DHL", "location": "" }],
  "trackingUrl": "https://my.dhlecommerce.nl/home/tracktrace/CT774481272DE"
}
```

The browser cannot ask other websites for their data directly (the browser's cross-origin rule blocks it). That is why the small server sits in between.

### Which carrier service is used

| Carrier | Public service used | Notes |
| --- | --- | --- |
| DHL Benelux | `api-gw.dhlparcel.nl/track-trace?key=…` | DHL eCommerce Netherlands/Belgium parcels: `JVGL…`, `CT…DE` and similar `…DE` international barcodes, most `3S…`, `JJD…`, `MDP…`. A DHL Express parcel uses another DHL service. In auto mode, when DHL has no scan yet (only a pre-notification) or no parcel at all, the Chinese tracker is asked as well so scans in China show up. |
| ASGYL | `gdasgyl.com:8082/selectTrack.htm?documentCode=…`, then the tracking page `trackIndex.htm` | Same service behind the China tracking page. When ASGYL puts a letter check (`verifyCode` + `imageServlet.sv` picture) before the page, the card shows that picture and the user types the letters. The app never reads or solves the code itself. The ASGYL session cookie is reused for 10 minutes so the next refresh does not ask again. Chinese status text in ASGYL results (status line, location and history) is translated into English with the free Google Translate endpoint, with MyMemory as a fallback. If both fail, the original text is shown. |

These are the public services the carriers' own tracking pages use. They are not official developer APIs with a contract. A carrier can change or rate-limit them at any time.

### Carrier guessing

| Number looks like | Carrier tried |
| --- | --- |
| `JVGL…` | DHL Benelux |
| Two letters + nine digits + `DE` (for example `CT774481272DE`) | DHL Benelux |
| `3S` + letters and digits | DHL Benelux (then ASGYL if DHL has no scan) |
| Anything else | ASGYL (China tracker) |

## Run it on your own computer

You need Node.js 20 or newer. No packages need to be installed.

```bash
node server.mjs
```

Then open <http://localhost:3000>.

The same code runs as a Cloudflare Worker. `freebuff-site.json` tells the hosting service to serve `public/` as static files and `src/worker.js` as the API.

## Files

```
public/index.html      Page structure and the "How this page finds your parcels" section
public/styles.css      All styling, including phone and tablet layouts
public/app.js          Form, saved list, API calls and parcel cards
src/track.js           Carrier detection and the two tracking lookups
src/dhl-statuses.js    Common DHL scan codes translated to English
src/worker.js          /api/track and /api/translate handlers for Cloudflare
server.mjs             /api/track and /api/translate handlers and static file server for local use
freebuff-site.json     Cloudflare deployment manifest
```

## Good to know

- **Your data:** tracking numbers and last results stay in your browser's local storage. There is no login and no database.
- **Delays:** a parcel can be on its way while the last scan is hours or days old. A missing scan does not always mean a problem.
- **Postcode:** for DHL it is optional. Add it in the postcode box, then press **Refresh all**.
- **ASGYL:** the site sometimes asks for a security check, and it is sometimes offline. The app reports this clearly instead of guessing. In that case, use the **Open ASGYL site** link on the card.
- **DHL Express:** not supported here. Use DHL's own tracking page for DHL Express numbers.
- **Unofficial:** this is an independent helper and is not connected to any carrier.
