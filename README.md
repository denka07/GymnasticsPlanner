# GymnasticsPlanner

A web platform for planning gymnastics seasons and the training sessions within them.

- [Data model](docs/data-model.md)
- [Implementation plan](docs/implementation-plan.md)

## Development

Requires Node.js 20 or later.

```bash
npm install
cp .env.example .env.local
npm run dev
```

The site runs at http://localhost:3000.

### Trying it without Google, with several accounts

Set `DEV_SIGN_IN_EMAIL` in `.env.local` (see `.env.example`) to be signed in as the test user "Dev Coach" without Google. This works only under `npm run dev`; production builds and unit tests ignore it (`src/lib/auth/dev-sign-in.ts`).

While it is on, the header shows a "Testanvändare" switcher for trying sharing with two accounts: Coach (`DEV_SIGN_IN_EMAIL`), Hjälptränare (`helper@example.test`) and Ny (`newcomer@example.test`). The choice is kept in the `dev_user` cookie. Share something as Coach with `helper@example.test`, then switch to Hjälptränare to see it under "Delat med mig". Ny has not signed in until you first switch to it, so it shows how a share waits for someone who has not signed in yet.

Dev Coach is an administrator in the `dev` database, so the switcher also tries the global library: as Coach, create a global station or exercise (or use "Gör global" on a personal one) and review submissions under Bibliotek → Granskning; as Hjälptränare, see global items read-only, use "Kopiera till mina", add your own exercises to a global station and send a personal item with "Skicka in för granskning".

| Command | What it does |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Build for production |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run the TypeScript compiler without output |
| `npm test` | Run the unit tests with Vitest |
| `npm run db:generate` | Create a migration from changes in `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to the database in `DATABASE_URL` (locally: the `dev` branch) |
| `npm run test:e2e` | Run the browser tests headless (see [Browser tests](#browser-tests)) |
| `npm run test:e2e:ui` | Run the browser tests in Playwright's UI mode |
| `npm run test:e2e:clean` | Remove data the browser tests left in the database |

## Browser tests

The main flows have Playwright tests in `e2e/`, one spec file per flow:

| Spec | Covers |
|---|---|
| `season-plan.spec.ts` | Creating a group and a season with a training day, disciplines and focus items; painting the grid by click, drag and keyboard; a break week clearing its column; kept after a reload |
| `session-planning.spec.ts` | Typing parts and activities in the week page's outline editor, durations and clock times; copying another session's content, and copying from another group's session right before in the same hall, which is offered first; copying from a shared group, where links to its owner's personal items become text and adapted copies |
| `session-page.spec.ts` | The session page at phone size: ticks and progress, resetting ticks, the note after the session, expanding a linked activity |
| `attachments.spec.ts` | Uploading a photo and a PDF to a session card, a fake photo refused, opening them from the session page and their headers, 404 for someone without access, deleting one and its stored file. Skipped without `BLOB_READ_WRITE_TOKEN` |
| `session-timer.spec.ts` | The part timer at phone size, with Playwright's clock: a countdown with "+1 min" kept across a reload, the red full-screen alert (focused) and "Bocka av", closing it with "Stäng" and Escape; a timer by the plan, replacing a running timer, stopping, a planned end that has passed |
| `equipment-configurations.spec.ts` | An administrator adding configurations to equipment (one with a colour, one with a PNG image), both drawn to scale on the equipment's page and the Redskap tab, the image's headers, changing the default, deleting the default and its stored image; Dev Helper seeing the page without edit controls and getting 404 from an administrator's action and the upload token route. The image steps are skipped without `BLOB_READ_WRITE_TOKEN` |
| `halls.spec.ts` | An administrator creating a hall in metres and drawing wall bars, a door, an MD pit and fixed equipment in the editor (size, label, drag onto the grid, Shift+arrows, rotate and undo, duplicate and delete), saving it, equipment fixed in a hall refused deletion; Dev Helper reading the hall; a training day's default hall and the question about upcoming stored sessions (yes and no); placeholders showing their slot's hall, a stored session copying it, and changing a session's hall on the week page |
| `station-layouts.spec.ts` | Drawing a personal station's layout (equipment within its quantity, an arrow with a length and label, a text), saving it and seeing it small in the list; lowering a quantity and the extra item removed on save with a note; a submitted station's drawing in the review, kept on approval and copied with "Kopiera till mina" |
| `plan-reading.spec.ts` | Reading a session's plans at phone size: the "Ritningar" and per-part "Ritning" buttons, the full-screen view with arrows between plans and the zoom buttons, tapping a station's number to reach and unfold its activity; nothing shown without plans |
| `plan-printing.spec.ts` | A viewer printing all of a session's plans or one, from the plans page and the print view: the order, the numbered text, landscape A4 pages for a wide hall (checked in a generated PDF); "Spara som bild" downloading a PNG |
| `library.spec.ts` | Equipment, a station with equipment and exercises; linking a station and exercises from an activity (creating an exercise by name); deleting an exercise an activity uses |
| `sharing.spec.ts` | The Dela dialog: view and edit access, removing a share, a share waiting for someone who has not signed in |
| `review.spec.ts` | Submitting a station with some of its exercises, withdrawing, rejecting with a comment, approving; what other users see; "Gör global" and "Kopiera till mina" |
| `start-page.spec.ts` | The week view and its navigation; the test-user switcher |
| `organizations.spec.ts` | Creating an organization, inviting a member, a group shared only with members, removing the member and the share with them |
| `organization-seasons.spec.ts` | An organization season: adding groups with the suggested link or new copy, changing its weeks (a season keeping its data gets its own), own weeks on the setup page, deleting it |
| `organization-events.spec.ts` | An admin creating an organization event; the group's week page, season plan and start page showing it read-only beside the season's own events, to a help coach with a share too; a member who is not an admin unable to change it; renaming and deleting it |

Install the browser once, then run them:

```bash
npx playwright install chromium
npm run test:e2e
```

`npm run test:e2e:ui` opens Playwright's UI mode. A run takes one to two minutes.

What they need:

- `.env.local` with `DATABASE_URL` (the `dev` branch) and `DEV_SIGN_IN_EMAIL`. The tests sign in through the development sign-in, choosing Dev Coach, Dev Helper or Dev Newcomer with the `dev_user` cookie, so they only work against `next dev`. The configuration starts `npm run dev` itself, or uses a dev server already running on port 3000 (set `E2E_PORT` to use another port, for example `E2E_PORT=3001 npx playwright test e2e/attachments.spec.ts`).
- For `attachments.spec.ts`, `BLOB_READ_WRITE_TOKEN` in `.env.local` (see "File storage" below). The tests store their files under `e2e/<run id>/` in the Blob store: the configuration sets `ATTACHMENTS_PATH_ENV=e2e/<run id>` for the dev server it starts. A dev server you started yourself stores them under `development/` unless you start it with the same `ATTACHMENTS_PATH_ENV` and `E2E_RUN_ID`; either way the clean-up below removes them.
- Dev Coach must be an administrator in that database (equipment and review flows).
- Chromium only. Most tests run at desktop size; `session-page.spec.ts`, `session-timer.spec.ts` and `plan-reading.spec.ts` run in a phone-sized project with touch. Tests run one at a time, since they share the test users and the database.

How data is cleaned up: the tests run against the `dev` database next to real example data, so they never read or change data they did not create. Each test names everything it creates `E2E <run id> <test id> …` and removes all of it when it ends, whether it passed or not; the run starts and ends by removing anything named `E2E …` that is left, and `npm run test:e2e:clean` does the same by hand (`e2e/support/clean.mjs`; it refuses any prefix other than `E2E `). Files attached to the removed sessions are deleted from the Blob store too when nothing else refers to them; the run ends by deleting everything under its `e2e/<run id>/` folder, and `npm run test:e2e:clean` also deletes files under `e2e/` older than a day. One exception: the sharing test deletes the Dev Newcomer user row, which owns nothing, so that a share can wait for a first sign-in; the row comes back the next time Dev Newcomer opens a page.

Set-up that is not the subject of a test (a season with sessions, library items) is written straight to the database by `e2e/support/seed.ts`. The browser tests are not part of the required checks before committing; run them when a change touches a covered flow.

### On pull requests

The workflow `.github/workflows/e2e.yml` runs the browser tests on every pull request (and by hand from the Actions tab). Each run creates its own Neon branch from `dev`, so the test users exist and Dev Coach is already an administrator; applies pending migrations to it; runs the tests against `next dev`; and deletes the branch when it ends, whatever the outcome. A run takes about five minutes. On failure the Playwright report and traces are kept as the artifact `playwright-report` for 14 days. A newer push to the same pull request cancels the run in progress.

It needs the repository variables `NEON_PROJECT_ID` and `NEON_AUTH_BASE_URL` and the secrets `NEON_API_KEY` (shared with `cleanup-preview-branch.yml`) and `BLOB_READ_WRITE_TOKEN` (the Blob store's token; without it `attachments.spec.ts` is skipped). The cookie secret is generated for each run, since the development sign-in never uses it.

A test that needs new data in the test users (for example a new administrator) must create it itself or be added to `dev`, since each run starts from a copy of `dev`.

## File storage

Session attachments (photos and PDFs, at most 10 MB) are kept in a private Vercel Blob store. The app signs in to it with the store's read-write token, `BLOB_READ_WRITE_TOKEN`, which must be set by hand in the Vercel project for Production and Preview: connecting the store (with the prefix `ATTACHMENTS`) only adds `ATTACHMENTS_STORE_ID` and `ATTACHMENTS_WEBHOOK_PUBLIC_KEY`, for keyless sign-in, which the client uploads here do not use. A new or changed value only reaches deployments made after it. Locally, put the same token in `.env.local`, and on GitHub in the secret of the same name for the browser tests. Without it the app works, but uploading says attachments are unavailable. The token stays on the server: the browser never gets it or a store URL.

- Paths keep environments and sessions apart: `<env>/sessions/<session id>/<random>-<safe file name>`, where `<env>` is `VERCEL_ENV` (`production`, `preview`), `development` locally, or `ATTACHMENTS_PATH_ENV` when set (the browser tests use `e2e/<run id>`). Previews share the store with production but write under `preview/`.
- Uploading: a file goes straight from the browser to the store, because Vercel functions accept request bodies of at most 4.5 MB (server actions 1 MB by default). A server action first checks edit access and picks the path; `POST /api/attachments/upload` then issues a short-lived client token only for that path, the accepted types and 10 MB; and a second server action reads the stored file's size and first bytes, deletes it if it is not a photo or PDF, and adds the attachment row (`src/lib/data/attachments.ts`). The store's upload-completed callback is not used, since it cannot reach a local dev server.
- Opening: `GET /api/attachments/<id>` checks view access and streams the file with its type, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff` and `Cache-Control: private`; anyone else gets 404.
- Deleting an attachment, an extra session, a season or a group deletes the stored files no attachment refers to any more, after the database delete. Failures are logged and do not stop the delete; a file left behind only costs storage. A file uploaded but never registered (the browser closed between the two steps) is left behind the same way.

Equipment images (PNG, JPEG or WebP, at most 5 MB; never SVG) use the same store and the same three upload steps, for administrators only (`src/lib/data/equipment-configurations.ts`):

- Paths: `<env>/equipment/<equipment id>/<random>-<safe file name>`. The token route is `POST /api/equipment-images/upload`; the image is checked by its first bytes before the configuration gets it.
- Opening: `GET /api/equipment-images/<configuration id>?v=<version>` serves the image to any signed-in user with its type, `nosniff` and private caching. `v` is the random part of the file name, so a replaced image gets a new URL: with the current version the answer may be cached for a year, otherwise it must be revalidated.
- Replacing or removing an image, deleting a configuration and deleting equipment delete the old stored images after the database change, best effort as above.

Hall floor and feature images work the same way (`src/lib/data/halls.ts`), except that the floor or a feature gets its image only when the whole hall is saved:

- Paths: `<env>/halls/<hall id>/<random>-<safe file name>`. The token route is `POST /api/hall-images/upload`; the image is checked by its first bytes right after the upload and again when a hall is saved with it.
- Opening: `GET /api/hall-images/<hall id>/<file name>` serves the hall's floor image or an image a feature of that hall uses to any signed-in user, and an administrator's upload that is not saved yet. The file name starts with the random part, so it plays the role of equipment images' `v`: a saved image may be cached for a year.
- Saving a hall deletes the images in its folder that neither the floor nor a feature uses any more, except uploads younger than an hour; deleting a hall deletes its folder.

## Neon branches

Besides `main` (production) and `dev`, the Vercel integration creates a branch `preview/<git-branch>` for each pull request's preview deployment, and `cleanup-preview-branch.yml` deletes it when the pull request is merged or closed. The browser test workflow's `ci/e2e-…` branches live only while a run lasts. The plan allows 10 branches; if a preview or test run fails with "Resource provisioning failed", look for left-over branches.

## Databases

The Neon project has two long-lived branches (see "Neon branches" above for the others). Production deployments on Vercel use the default branch. Local development uses the branch `dev`, set as `DATABASE_URL` in `.env.local`.

Run `npm run db:migrate` locally to apply migrations to `dev`. Production is migrated automatically: Vercel runs the `vercel-build` script, which applies pending migrations before building a production deployment.

Preview deployments work the same way on their own database: the Vercel integration gives each one a Neon branch `preview/<git-branch>` copied from production, and `vercel-build` applies the pending migrations to that copy (the script stops the build if a preview's database is ever the production endpoint). Each preview branch has its own Neon Auth, which already trusts the preview's addresses; on a preview the app always derives that address from the preview's `DATABASE_URL` (`src/lib/auth/base-url.ts`; the integration's `DATABASE_NEON_AUTH_BASE_URL` points at production's Neon Auth). `NEON_AUTH_COOKIE_SECRET` must be set for the Preview environment too.

## Layout

| Path | Contents |
|---|---|
| `src/app` | Pages and layouts; the library is under `/library` (`stations`, `exercises`, `equipment`, `halls`, and `review` for administrators) |
| `src/components/ui` | shadcn/ui components |
| `src/db` | Database schema and client |
| `src/lib/auth` | Google sign-in through Neon Auth and the current user |
| `src/lib/access` | Access checks for groups, seasons, sessions and library items, from ownership and shares; the pure rules are in `levels.ts` |
| `src/lib/data` | Data layer: reads and writes, each authorised on the server |
| `src/lib/library.ts` | Library rules and helpers: access, who may change which station–exercise links, copy, submit, withdraw, review and make global; search, equipment lines |
| `src/lib/outline.ts` | The session outline editor's model: parts, activities and their station and exercise links |
| `src/lib/drawing`, `src/components/drawing` | Drawn plans: pure helpers (centimetres to metres, how a configuration is drawn, a scale that fits), the editor's geometry and undo history (`editor.ts`, `history.ts`), the lines of hall features' default looks; the SVG pieces that draw configurations, halls and a 1 m scale bar, and the shared drawing editor (`drawing-editor.tsx`) |
| `src/lib/halls.ts`, `src/components/halls` | Hall rules (feature kinds and their defaults, sizes in metres, the saved input, image paths) and the hall editor |
| `src/lib/equipment-configurations.ts` | Equipment configuration rules: input, sizes, colours, images and their storage paths |
| `src/lib/weeks.ts` | Week helpers: Mondays, ISO week numbers |
| `src/i18n` | Language configuration |
| `messages` | Interface text, one file per language |
| `drizzle` | Database migrations |
