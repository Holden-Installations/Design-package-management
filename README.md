# Design Package Management

A monday board view on the Packages board (Design interface). The design team sees one searchable list of
packages, their deliverables and each deliverable's revisions. They can add a deliverable to a package and set a
revision's Action and Status Received.

| | |
|---|---|
| App ID | 12222399 |
| Hosted on | Packages (Design interface view) |
| Used by | Design team |

## Files

| File | What it holds |
|---|---|
| `index.html` | Page layout; loads the scripts below in order |
| `css/design-management-styles.css` | All styles |
| `js/monitoring.js` | Error monitoring: sends errors to the central Error Ingest workflow (loaded first) |
| `js/design-management-api.js` | monday SDK and monitoring set-up, API version, CONFIG (board and column IDs), loading app data, creating deliverables |
| `js/design-management-search.js` | App state, HTML helpers, search index and scoring, local data indexes |
| `js/design-management-ui.js` | Status controls, toasts, saving Status Received / Action, expand and collapse, rendering |
| `js/design-management-app.js` | Add-deliverable form, live sync, loading and error states, events and start-up (loaded last) |

The load order in `index.html` matters. All files share one scope, so a new top-level name must not reuse one
from another file.

## Workflow dependencies

- Creating a deliverable and setting its Category starts **Holden - Create First Revision**.
- Setting Internal Status or Status Received starts **Holden - Status Received Changes**.

If those workflows are off, deliverables created here get no revision, and status changes create no next revision.

## monday.com API version

All monday.com calls use API version **2026-07**, the same as the n8n workflows (handover document, Section 9.1).
It is set once in `js/design-management-api.js` (`const API_VERSION = "2026-07";`) and passed on every call.
The monday SDK is loaded from jsDelivr, pinned to `monday-sdk-js@0.5.9`.

To move to a newer API version, change that line, test on a test board, and release.

## Deploying

Pushing to `main` deploys through `.github/workflows/deploy.yml`, which calls Holden's shared monday deploy
workflow (`Holden-Installations/shared-workflows`, `monday-deploy.yml`). Pull requests to `main` run it too, and
it can be started by hand from the Actions tab. It needs the `MONDAY_API_TOKEN` repository secret.

When you change a file, bump the `?v=` stamp on its `<script>` / `<link>` in `index.html` (currently `20261203`)
so browsers fetch the new copy.

Release steps (handover document, Section 8.7.5):
1. Make the change on a branch and open a pull request.
2. Test it against a test board.
3. Merge; the pipeline deploys it to monday code as a new app version.
4. Tag the release and record it in the app version register (handover document, Section 9.3).
