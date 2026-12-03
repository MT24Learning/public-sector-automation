# Seasonal Payroll

An offline, single-file app that prepares the complete payment dossier for seasonal workers in a Moroccan local authority, exact to the centime and ready for the Treasury.

It runs from a USB stick in Chrome on Windows. There is no server, no installation and no network access.

![Review step](docs/screenshots/03-review.png)

## Why it exists

Each seasonal worker's payment requires a paper dossier for the Treasurer and two expense records ("fiches navettes") in GID, the Treasury's expenditure system. Prepared by hand, a dossier took about one working day. A single rounding or copy error in one table was enough for the whole dossier to come back rejected.

The app replaces that with a short form: choose the worker, tick the months, type the days. One click then produces every document, with figures that agree across rows, columns and documents.

**In production since December 2026:** preparation dropped from about one working day to about 10 minutes, printing included. The first dossier was approved by the Treasury on first submission.

## What it produces

For each payment the app writes one folder (`year / worker / period`) containing:

| File | Content |
|---|---|
| `0-Complete-Dossier.pdf` | All the documents below in one PDF, for one-click printing |
| `1-Engagement-Letter-<year>-Q<n>.pdf` | *Lettre d'engagement*: one per calendar quarter, with grammatical agreement for M./Mme |
| `2-Statement-of-Amounts-Due.pdf` | *État des sommes dues*: one row per month, totals, RIB and the net amount in words |
| `3-Contributions-Statement.pdf` | *Cotisations salariales et patronales*: one row per month |
| `4-RCAR-VR1.pdf` | RCAR *Justificatif de versement* (form VR1), filled in automatically |
| `5-GID-Entry-Helper.pdf` | Internal sheet with every value to type into the two GID records |

See [`samples/`](samples/) for a full dossier generated with fictitious data.

## Calculation rules

All arithmetic is done in integer centimes, so there are no floating-point surprises.

| Quantity | Rule |
|---|---|
| Days | 1 to 22 per month (configurable) |
| Hours | days × 8 |
| Gross pay | hours × hourly rate (stored per year; 17,92 DH in 2026) |
| Employee RCAR share | 6 % of gross, **truncated** to the centime, month by month |
| Net pay | gross − employee share |
| Employer RCAR share | employee share × 2 |
| Totals | column sums, so every table cross-foots exactly |
| VR1 total | employee share + employer share |

Worked example: 22 days → 176 h × 17,92 = 3 153,92 gross. 6 % = 189,2352, truncated to **189,23**. Net = **2 964,69**, employer share = **378,46**, VR1 = **567,69**.

## Other features

- **Worker registry:** pick an existing worker or add a new one. The RIB is checked with its mod-97 key, which catches mistyped digits.
- **Month grid:** months already paid are locked for that worker. Advance payment of future months is allowed, since that is a normal practice.
- **Engagement-letter dates:** the start date is suggested but stays freely editable.
- **Worker number:** fixed per worker and per year.
- **History:** preview, re-save or cancel any dossier. Cancelling releases its months and leaves a `CANCELLED.txt` note in the folder.
- **GID entry window:** a copy button next to every text and amount, with amounts in the format GID displays.
- **Interface:** Arabic, with French documents and a dark mode.

## Privacy by design

- Worker data (names, CIN, RIB) is written only to a folder the user chooses on their own computer.
- Everything specific to an organisation lives in a separate settings file: letterhead, signatories, budget codes, RCAR membership details, logo. That file is never part of this repository.
- [`config/example-settings.json`](config/example-settings.json) is a generic template to adapt.

## Using it

**Try it in your browser first:** [live demo](https://mt24learning.github.io/public-sector-automation/apps/seasonal-payroll/dist/Seasonal-Payroll.html?demo). It uses fictitious data that stays in the browser tab, and works in desktop Chrome or Edge.

To use it for real:

1. Download [`dist/Seasonal-Payroll.html`](dist/Seasonal-Payroll.html) and open it in Chrome or Edge. The app needs the File System Access API.
2. Create a dedicated folder, for example on the desktop, and select it in the app.
3. Import your settings file, or start from the example settings and edit them in **الإعدادات** (Settings).

## Building from source

```bash
npm install        # pdf-lib and fontkit
npm test           # calculation engine tests (node --test)
python3 build.py   # writes dist/Seasonal-Payroll.html
```

`build.py` inlines the libraries, fonts, styles and scripts into one HTML file.

| Path | Content |
|---|---|
| `src/core.js` | Calculation engine (no UI) |
| `src/docs.js` | PDF documents (pdf-lib) |
| `src/ui.js` | Interface, storage and generation flow |
| `src/app.css`, `src/index.html` | Layout and template |

## Screenshots

| | |
|---|---|
| ![New worker](docs/screenshots/01-new-worker.png) | ![Months](docs/screenshots/02-months.png) |
| ![Generated](docs/screenshots/04-generated.png) | ![History](docs/screenshots/07-history.png) |
| ![GID entry](docs/screenshots/05-gid-entry.png) | ![Dark mode](docs/screenshots/08-dark-mode.png) |

## Credits and licence

- Code: MIT. See [LICENSE](../../LICENSE).
- Bundled libraries: [pdf-lib](https://github.com/Hopding/pdf-lib) and [@pdf-lib/fontkit](https://github.com/Hopding/fontkit), both MIT.
- Fonts: Carlito and IBM Plex Sans Arabic, both SIL Open Font License 1.1. See [fonts/FONTS-LICENSE.md](fonts/FONTS-LICENSE.md).
- The VR1 layout reproduces the public RCAR form so it can be filled in. RCAR's logo is not included.

Part of [Public Sector Automation](../../README.md). Built by **Mohammed Tahri** ([MT24Learning](https://github.com/MT24Learning)), signature MT24–O.5.5.
