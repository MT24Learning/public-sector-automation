# Municipal Invoicing

An offline, single-file app that turns the monthly tonnage recap of an inter-municipal group (*groupement de communes*) into the invoices, statements and summaries sent to each member commune. Every amount is exact to the centime.

It runs from a USB stick in Chrome on Windows. There is no server, no installation and no network access.

![Recap import and checks](docs/screenshots/01-recap-checks.png)

## Why it exists

Every month the group bills each member commune for the waste it delivered. Most communes need an Arabic statement, and some also need a French invoice. All of it was prepared by hand from the operator's monthly recap workbook. That meant about one working day of retyping weights, converting units and computing VAT for every commune, with a real risk of a centime slipping somewhere.

The app reads the recap workbook directly, checks it, computes every line and writes all the documents in one click.

**In production since December 2026:** the monthly invoicing of 16 communes dropped from about one working day to about 10 minutes, printing included.

## What it does

**Reads the recap**

- Opens the `.xlsx` recap with a built-in reader (zip + XML), with no external library.
- Finds the month from the title and maps each column to a commune.

**Checks the recap before anything is computed**

- Every commune's daily weights add up to the workbook's own `TOTAL` row, to the kilogram.
- The grand total matches the `TOTAL (KG)` column.
- Several sheets in the same workbook agree with each other.
- It flags non-numeric, negative or out-of-month values, unknown columns and missing communes.
- Each problem is highlighted on the commune's row, so it can be corrected directly in the table.

**Writes one month's documents**

- An Arabic statement for every commune, and a French invoice for the communes that ask for one.
- A monthly summary in Arabic and French.

**Over the year**

- An annual summary in Arabic and French: tonnage per month, amounts and the financial position of each commune.
- Cumulative invoices over any set of months, picked from the records.
- Payment tracking: opening balances, recorded payments and the remaining balance carried into each document.
- A record per month, so documents can be regenerated without double counting, and earlier months recalled.

**Interface**

- Arabic interface with dark mode.
- If the browser cannot write to a folder, the documents are downloaded as a single zip instead.

See [`samples/`](samples/) for a fictitious recap workbook and documents generated from it.

## Calculation rules

All arithmetic uses integers: centimes for money, hundredths of a tonne for quantities.

| Quantity | Rule |
|---|---|
| Quantity | kg ÷ 1 000, kept to 0,01 t (exact when the weight is a multiple of 10 kg; otherwise half-up and flagged) |
| Amount excl. VAT (HT) | quantity × unit price, rounded half-up to the centime |
| VAT | HT × VAT rate, rounded half-up to the centime |
| Amount incl. VAT (TTC) | HT + VAT |
| Totals | sums of the commune lines, never recomputed from totals |

Worked example from the samples: 452 930 kg → 452,93 t. At 100,00 DH/t, HT = 45 293,00, VAT 20 % = 9 058,60, TTC = 54 351,60.

## Privacy by design

- Everything specific to an organisation lives in a separate settings file that is never part of this repository: letterhead, communes, unit price, signatories.
- Recap workbooks, generated documents and records stay in a folder the user chooses on their own computer.
- [`config/example-settings.json`](config/example-settings.json) is a generic template with five fictitious communes.

## Using it

**Try it in your browser first:** [live demo](https://mt24learning.github.io/public-sector-automation/apps/municipal-invoicing/dist/Municipal-Invoicing.html?demo). It uses fictitious data that stays in the browser tab, and works in desktop Chrome or Edge.

To use it for real:

1. Download [`dist/Municipal-Invoicing.html`](dist/Municipal-Invoicing.html) and open it in Chrome or Edge.
2. Create a dedicated folder and select it in the app.
3. Import your settings file, or try the example settings.
4. Drop in the monthly recap workbook. You can try it with [`samples/Sample-Monthly-Recap.xlsx`](samples/Sample-Monthly-Recap.xlsx).

## Building from source

```bash
npm install        # pdf-lib, fontkit, bidi-js
npm test           # calculation engine tests (node --test)
python3 build.py   # writes dist/Municipal-Invoicing.html
```

| Path | Content |
|---|---|
| `src/core.js` | Calculation engine and `.xlsx` reader (no UI) |
| `src/docs.js` | PDF documents (see below) |
| `src/ui.js` | Interface, storage, records and payments |
| `src/app.css`, `src/index.html` | Layout and template |

`src/docs.js` builds the PDFs with pdf-lib. Arabic text is shaped into presentation forms and reordered with bidi-js, because pdf-lib has no Arabic shaping of its own.

## Screenshots

| | |
|---|---|
| ![Review](docs/screenshots/02-review.png) | ![Generated](docs/screenshots/03-generated.png) |
| ![Preview](docs/screenshots/04-preview.png) | ![Summaries](docs/screenshots/05-summaries.png) |
| ![Payments](docs/screenshots/06-payments.png) | ![Dark mode](docs/screenshots/08-dark-mode.png) |

## Credits and licence

- Code: MIT. See [LICENSE](../../LICENSE).
- Bundled libraries: [pdf-lib](https://github.com/Hopding/pdf-lib), [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) and [bidi-js](https://github.com/lojjic/bidi-js), all MIT.
- Fonts: Amiri, Carlito and IBM Plex Sans Arabic, all SIL Open Font License 1.1. See [fonts/FONTS-LICENSE.md](fonts/FONTS-LICENSE.md).

Part of [Public Sector Automation](../../README.md). Built by **Mohammed Tahri** ([MT24Learning](https://github.com/MT24Learning)), signature MT24–O.5.5.
