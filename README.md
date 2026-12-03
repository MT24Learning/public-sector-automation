# Public Sector Automation

Offline tools that turn a day of administrative paperwork into about ten minutes, exact to the centime. They were built and are used daily inside a Moroccan inter-municipal group (*groupement de communes*).

**Website and live demos:** https://mt24learning.github.io/public-sector-automation/

| Tool | What it does | Before | Now |
|---|---|---|---|
| [Seasonal Payroll](apps/seasonal-payroll/) | Prepares a seasonal worker's complete payment dossier: engagement letter, statement of amounts due, RCAR contributions, RCAR VR1 form and GID entry sheet | About one working day per dossier | About 10 minutes, printing included; approved by the Treasury on first submission |
| [Municipal Invoicing](apps/municipal-invoicing/) | Reads the monthly tonnage workbook, checks it and writes Arabic statements, French invoices, monthly and annual summaries, cumulative invoices and payment tracking for 16 member communes | About one working day per month | About 10 minutes, printing included |

Each tool has a live demo, a README with its calculation rules, sample documents and engine tests.

## Shared principles

- **Offline and private.** Each tool is a single HTML file that runs from a USB stick in Chrome, with no server and no network calls. Working data stays in a folder on the user's own computer.
- **No organisation data in this repository.** Letterheads, names, budget codes and bank details live in a separate settings file that is never committed. Every name and figure in the demos and samples is fictitious.
- **Exact arithmetic.** All money is handled as integer centimes, and every table cross-foots.
- **Checked inputs.** Workbooks are reconciled against their own totals, RIBs are verified with their check key, and months already paid are locked.

## Repository layout

```
index.html                 project website (GitHub Pages)
site/                      website fonts
apps/seasonal-payroll/     payroll tool: src, tests, samples, screenshots, built app in dist/
apps/municipal-invoicing/  invoicing tool: same structure
```

Each app builds on its own:

```bash
cd apps/seasonal-payroll   # or apps/municipal-invoicing
npm install && npm test && python3 build.py
```

## Licence

Code under the [MIT licence](LICENSE). The bundled fonts are under the SIL Open Font License 1.1 (see each app's `fonts/` folder and `site/fonts/`).

Built by **Mohammed Tahri** ([LinkedIn](https://www.linkedin.com/in/mohammed-tahri24), [MT24Learning](https://github.com/MT24Learning)), signature MT24–O.5.5.
