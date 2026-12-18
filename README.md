# Multi-Business Expense Tracker

A day-to-day expense tracking app for people who run more than one business. One place to
upload receipts, keep every business's expenses and totals separate, back everything up to
Google Drive, and generate a CPA-ready PDF at tax time.

## Stack

The repository was empty, so per the brief this uses:

- **Next.js 16** (App Router) + **TypeScript**
- **PostgreSQL** via **Prisma 6** (money stored as `Decimal(14,2)`, never floats)
- **NextAuth** (credentials provider, JWT sessions) for app sign-in
- **Private object storage** behind a pluggable adapter: a local-filesystem adapter for
  dev/test (with its own signed-URL mechanism) and an S3-compatible adapter for production
- **Google Drive** (`googleapis`, OAuth) for the optional receipt inbox and for backups
- **OCR/text extraction** fully offline: `pdf-parse` for embedded PDF text (and to rasterize
  scanned PDF pages), `tesseract.js` with npm-bundled English trained data for images and
  scanned-PDF fallback — no API key or network call needed for this to work
- **pdfkit** for the CPA tax report PDF
- **@modelcontextprotocol/sdk** for the MCP connector
- **Vitest** against a real local Postgres database for tests

## Project layout

```
prisma/schema.prisma        Data model + migrations
src/lib/                    Cross-cutting: auth, authz, crypto, money, storage adapters, Drive client
src/server/                 Business logic services (one file per concern), reused by web routes AND MCP
src/app/api/                Next.js route handlers (thin wrappers around src/server services)
src/app/...                 Pages (server components) + small client components for forms
tests/                      Vitest integration tests against a real Postgres test DB
```

Every business-scoped operation — web route, page, or MCP tool — goes through the same
chokepoint: `requireMembership(userId, businessId, opts)` in `src/lib/authz.ts`. Nothing reads
or writes business data without it.

## 1. Local setup

### Prerequisites

- Node.js 20+
- A PostgreSQL 14+ server

### Install and configure

```bash
npm install
cp .env.example .env
```

Edit `.env`:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `NEXTAUTH_SECRET` | Random 32+ byte secret for session JWTs |
| `APP_ENCRYPTION_KEY` | 64 hex chars (32 bytes) — AES-256-GCM key used to encrypt Drive OAuth tokens at rest. Generate with `openssl rand -hex 32` |
| `STORAGE_DRIVER` | `local` (dev/test) or `s3` (production) |
| `LOCAL_STORAGE_DIR` / `LOCAL_STORAGE_SIGNING_SECRET` | Only for `local` driver |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT` | Only for `s3` driver |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` | Google OAuth (optional — see §3) |
| `BACKUP_CRON_SECRET` | Shared secret for the scheduled-backup trigger endpoint |

### Database

```bash
npm run db:migrate        # creates/updates your dev database from prisma/migrations
```

### Run it

```bash
npm run dev
```

Visit `http://localhost:3000`, register an account (this also creates your first business),
and start adding expenses.

### Deploying (Vercel or similar)

`npm run build` runs `prisma migrate deploy` before `next build`, so every deploy keeps the
database schema in sync automatically — you don't need a separate manual migration step in
production, including the first deploy against a brand-new empty database. This also sidesteps
providers (like Vercel's native Postgres/Neon integration) that mark `DATABASE_URL` **Sensitive**
and refuse to show its value in the dashboard: the build process still gets it, you just never
need to copy it out yourself.

Set these as environment variables on the host, scoped to the Production environment:

- `DATABASE_URL` — real value, not blank (an env var that exists but has an empty value is **not**
  the same as unset — some of the checks below specifically fail on that, not on missing)
- `NEXTAUTH_SECRET`, `APP_ENCRYPTION_KEY` — generate with `openssl rand -hex 32`
- `NEXTAUTH_URL` — your actual deployed URL, e.g. `https://your-app.vercel.app` (must include
  `https://`; an empty value here crashes the build with `TypeError: Invalid URL`, since NextAuth
  only falls back to a default when the variable is completely unset, not when it's blank)
- `STORAGE_DRIVER` — `local` does not persist on serverless hosts (no writable disk across
  requests); use `s3` unless you're relying entirely on Drive-reference-mode receipts (§2)
- Everything else from `.env.example` as needed (`DRIVE_RECEIPT_MODE`, Google OAuth vars,
  `BACKUP_CRON_SECRET`)

## 2. Object storage

Receipts are stored as objects, never in the database. `src/lib/storage/types.ts` defines the
adapter contract (`putObject`, `getObject`, `deleteObject`, `getSignedDownloadUrl`). Every
place that hands out a receipt download first calls `requireMembership(...)`, *then* asks the
storage adapter for a short-lived signed URL (300s) — see
`src/app/api/businesses/[businessId]/receipts/[receiptId]/download/route.ts`. Clicking a receipt
anywhere in the app opens it in an in-page preview modal (`ReceiptPreviewModal`, an iframe), not
a download — signed URLs are served with `Content-Disposition: inline` and the correct
`Content-Type` for exactly that; a reference-mode Drive receipt uses Drive's own `/preview`
embed URL the same way.

- **`local`** (default, for dev/test): files live under `LOCAL_STORAGE_DIR`. Signed URLs are
  HMAC-signed tokens verified by `/api/files/download`, the same contract a cloud presigned URL
  would have — the token alone grants time-limited access, independent of any session.
- **`s3`**: set `STORAGE_DRIVER=s3` and the S3 vars above. Uses real S3 presigned URLs. Works
  with S3-compatible providers (MinIO, R2, Backblaze B2, etc.) via `S3_ENDPOINT`.
- **Serverless hosts (Vercel, etc.)**: `local` does **not** work in production there — those
  functions have no persistent writable disk across requests, so a receipt saved by one
  invocation is gone by the next. Use `s3` (any S3-compatible bucket; Cloudflare R2's free tier
  comfortably covers a small deployment) for any direct photo/desktop upload to actually persist.
  Drive-sourced receipts can skip object storage entirely — see `DRIVE_RECEIPT_MODE` below.

### Drive-only receipts (skip object storage entirely)

If every receipt comes in through the Drive inbox (or is attached via the MCP `create_expense`/
`attach_receipt_to_expense` tools — see §7) rather than direct photo/desktop upload, you don't
need S3/R2 at all. `DRIVE_RECEIPT_MODE=reference` (the **default**) keeps no copy of a
Drive-sourced file in object storage: the file's content is still fetched once to run OCR and to
compute a dedup hash, but nothing is persisted — "view receipt" opens the file in Drive directly
instead of serving a signed URL.

Trade-offs to know about before relying on this for more than solo use:

- **Access control shifts to Drive's own sharing**, not this app's membership check. A teammate
  who's a member of the business in the app but not shared on the Drive file/folder will hit an
  Access Denied in Drive when they click "view receipt" — the app can't do anything about that.
- **No fallback copy.** If the Drive connection is disconnected or the file gets moved/deleted in
  Drive, that receipt's link breaks permanently; there's no owned copy to fall back to.
- **Direct uploads (phone/desktop) still need object storage regardless** — there's no Drive file
  to reference for those, so with no `STORAGE_DRIVER` configured, direct uploads simply have
  nowhere to persist to.
- **Backups and restores are unaffected.** A backup always re-downloads the real bytes from Drive
  at backup time and writes real files into the snapshot, and a restore always writes real files
  into whatever object storage the *restoring* deployment has configured — reference mode only
  affects the live, day-to-day storage decision, never the backup/restore contents.

To go back to the original behavior at any time — no code changes, no data migration — set
`DRIVE_RECEIPT_MODE=copy` and configure `STORAGE_DRIVER=s3`. Every *new* Drive-sourced receipt
then gets its own stored copy again; existing reference-only receipts keep working exactly as
they do now (as Drive links).

## 3. Google Drive setup

Drive serves two independent purposes per business: an **optional inbox** (read existing
receipt files you already saved there) and a **backup destination** (write-only recovery
copies). The connection itself is scoped **per business, not per user** —
`DriveConnection.businessId` is the unique key (`prisma/schema.prisma`), so two businesses, even
ones the same person manages, can connect entirely different Google accounts. Whoever connects
it needs the OWNER role on that business; `connectedByUserId` is kept only as an audit trail and
has no bearing on which account's tokens actually get used. Each connection uses the narrowest
scope that supports folder picking: **`https://www.googleapis.com/auth/drive.file`** (plus the
minimal, non-sensitive `userinfo.email` scope, used only to label which account is connected).

Why `drive.file` specifically:

- It does **not** grant blanket read access to the connected account's entire Drive.
- It is Google's recommended scope for "app reads/writes specific user-selected
  files/folders," and is far narrower than `drive.readonly` or `drive`.

**Important consequence of that narrowness**: `drive.file` only grants access to files/folders
the app *created itself*, or that the user explicitly selected through **Google Picker**.
Pasting an existing folder's ID into a text field — which is how this was first built — does
**not** grant access; Google returns a plain 404 "File not found" for it, indistinguishable from
a typo, even though the ID is correct and the user owns the folder. The fix is Google Picker
(`src/lib/googlePicker.ts`): when a user picks a folder through it, the grant covers that
folder's contents going forward too, including files added to it later by any means — which is
exactly what makes an ongoing "drop receipts here" inbox folder (and the MCP
`create_expense`/`attach_receipt_to_expense` `receiptDriveLink` flow, for files saved inside a
picked folder) work at all.

### Enable it

1. In Google Cloud Console, create an OAuth 2.0 Client ID (type: Web application) and enable the
   Google Drive API (APIs & Services → Library).
2. Add an authorized redirect URI matching `GOOGLE_REDIRECT_URI` in your `.env`
   (e.g. `http://localhost:3000/api/drive/oauth/callback`) — this stays the same regardless of
   which business is connecting; the business id travels through the OAuth `state` param, not
   the URL.
3. Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in `.env`.
4. Also create a separate **API key** (APIs & Services → Credentials → Create Credentials → API
   key) for Google Picker — this is not the OAuth client, just a key. Restrict it (Application
   restrictions → HTTP referrers) to your app's domain(s), and (API restrictions) to the Google
   Picker API and Google Drive API. Set it as `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY` — it's
   intentionally public-side since Picker runs in the browser; the referrer restriction is what
   keeps it from being usable from anywhere else.
5. In the app, switch to the business you want to connect, then go to **Drive & Backups** →
   **Connect Google Drive**. Repeat per business — each one gets its own "Connect"/"Disconnect"
   on its own Drive & Backups page, and nothing is shared between them.
6. Click **Choose folder from Drive** for the inbox and/or backup folder and pick an existing
   folder (or one you've just created in Drive) through the picker dialog that opens.

The app refuses to let a business's inbox and backup folders be the same folder, or nested
inside one another (checked by walking both folders' ancestor chains — see
`src/server/driveFolderService.ts`), so a backup write can never be picked up as an import
source.

Picker needs a live OAuth access token in the browser to authenticate the selection; it's
fetched on demand from `GET /api/businesses/[businessId]/drive/picker-token` (OWNER-only, same
gate as everything else Drive-configuration-related), scoped to `drive.file` already, and never
persisted client-side beyond that one picker session.

### Without live Google credentials

Every Drive-dependent code path (`src/lib/drive/types.ts` → `DriveClient` interface) is
exercised in tests through `FakeDriveClient` (`src/lib/drive/fakeDriveClient.ts`), an in-memory
stand-in with the same folder/file/ancestor semantics as real Drive. The import, backup, and
restore logic itself needs no live credentials to verify — only the OAuth connect flow and the
actual Google API calls do (see the live-credential checklist in §8).

## 4. Receipt processing pipeline

One pipeline (`src/server/receiptPipeline.ts`) handles both direct uploads and Drive imports
identically:

1. Hash the file (SHA-256). If a receipt with that exact hash already exists in the business
   (from either ingestion method), skip as a duplicate — no new expense.
2. Store the file, extract text (`src/server/textExtraction.ts`): embedded PDF text when
   present, otherwise OCR (image, or a scanned PDF rendered to pages and OCR'd).
3. Parse merchant/date/amount/currency/billed-to with narrow regex heuristics
   (`src/server/receiptParsing.ts`) that only ever return a value when they're confident —
   never a guess.
4. Decide: merchant/date/amount/currency all present, currency is USD, billed-to doesn't
   conflict with the business, and it's not a likely duplicate (same merchant/date/amount as an
   existing posted expense, but different file bytes) → **posted**. Otherwise → **pending
   review**, with a specific reason attached.
5. Drive file IDs are unique per business at the database level
   (`ImportItem.businessId + driveFileId`), so re-running an import on the same folder can never
   create a second expense for the same file.

All receipt text and filenames are treated as untrusted: they only ever flow through the
regexes above into typed fields, never into a shell command, SQL string, or raw HTML.

### Attaching a receipt by pasting a Drive link

Besides direct upload and the Drive inbox import above, both the **Add expense** and **Edit
expense** pages have a "Receipt — Google Drive link" field for a receipt that's already sitting
in Drive, without re-uploading or re-running an import. It goes through the exact same
`attachDriveReceiptLink` function as the MCP tools (§7) — same verified/unverified duality,
same dedup rules. On **Edit expense** it attaches immediately (its own endpoint,
`POST .../expenses/:id/receipt-link`); on **Add expense** it attaches right after the expense
is created, as part of the same save. Once attached, the receipt shows up next to the expense
with the same in-app preview modal (iframe on Drive's `/preview` embed) direct uploads and
Drive-imported receipts use.

## 5. Backups and restore

**Back up now**, from the Drive & Backups settings page, or automatically on the schedule you
set there (daily/weekly, a chosen UTC hour). Each run creates a dated folder
(`backup-<ISO timestamp>`) inside the business's backup folder containing:

- `ledger.csv` — open it in Excel/Sheets directly
- `export.json` — versioned, machine-readable: categories, expenses (posted *and* pending
  review), receipt metadata, merchant→category rules, and Drive-file-id/content-hash dedup
  state. No credentials or tokens are ever included.
- `receipts/<id>__<original filename>` — a copy of every original receipt file
- `manifest.json` — written **last**, only after every other file has been uploaded and its
  checksum verified by re-downloading it. A snapshot folder without a manifest is never
  considered valid or restorable.

If a backup fails partway through, that run is marked failed; the previous successful
snapshot's folder and database row are completely untouched (each snapshot is independent).

A backup does **not** fail just because one receipt's Drive file can't be fetched (this happens
for unverified-link receipts — see §7 — whose bytes were never confirmed to exist). That one
file is skipped and the backup otherwise completes normally; the UI reports how many were
skipped so you know some receipts in the snapshot are metadata-only. Restoring such a snapshot
recreates the receipt row (with its Drive link intact) but leaves it without a stored copy —
the pre-existing manifest-checksum validation still fails the restore outright if a file the
manifest *does* claim to include turns out corrupted or tampered with.

### Restoring

Go to **Restore**, download a dated snapshot folder from Drive as a ZIP, and upload it. The app
validates every file against the manifest's checksums, shows a preview (business name, counts),
and only restores after you confirm. Restoring always creates a **new** business workspace —
it never overwrites anything — and that workspace only becomes visible/active after every row
has been written inside one database transaction, so a failed or interrupted restore can never
leave a half-restored business sitting in your workspace list. Restoring is safe to retry: it
re-reads the same uploaded snapshot and creates a fresh business id each time.

This also means restore works from nothing but the downloaded ZIP — it needs no working
database row for the original business and no live Drive connection, which is what makes it a
real "lost my hosting account" recovery path, not just an in-app undo.

### Scheduled backups

`POST /api/cron/backups` with header `Authorization: Bearer <BACKUP_CRON_SECRET>` runs every
business whose schedule is due. Next.js has no built-in scheduler, so point any external one at
this endpoint, e.g.:

```bash
# crontab, every hour
0 * * * * curl -s -X POST https://your-app/api/cron/backups -H "Authorization: Bearer $BACKUP_CRON_SECRET"
```

(or a Vercel Cron Job, a GitHub Actions scheduled workflow, etc.) `npm run cron:backups` triggers
it against a local dev server.

### The database provider's own backups (a separate recovery layer)

Drive snapshots protect your data if you lose the app or its hosting account. Your database
provider's built-in backup feature protects you from database-level incidents (corruption, a
bad migration, accidental deletion) independently of the app entirely. Enable and verify it:

- **Managed Postgres (RDS, Supabase, Neon, Render, etc.)**: enable automated daily snapshots
  and point-in-time recovery (PITR) in the provider's dashboard — usually on by default on paid
  tiers. Verify by restoring a snapshot to a new instance and running
  `SELECT count(*) FROM "Expense";` against it.
- **Self-hosted Postgres**: schedule `pg_dump` (logical) or `pg_basebackup` + WAL archiving
  (physical, for PITR). Verify a dump with:
  ```bash
  pg_dump -Fc "$DATABASE_URL" > backup.dump
  pg_restore --list backup.dump   # confirms the dump is structurally valid
  createdb expense_tracker_verify
  pg_restore -d expense_tracker_verify backup.dump
  ```
  Do this on a schedule (cron) and test-restore it periodically — a backup you've never restored
  is unverified.

## 6. Categories, dashboard, tax reports

19 Schedule-C-informed categories are seeded on every new business (Advertising, Vehicle
Expenses, Contract Labor, Insurance, Legal & Professional Services, Office Expenses, Rent,
Repairs & Maintenance, Supplies, Taxes & Licenses, Travel, Meals, Utilities, Wages, Software &
Subscriptions, Payment Processing Fees, Inventory & Cost of Goods Sold, Equipment & Fixed
Assets, Uncategorized). Meals, Vehicle Expenses, Inventory & COGS, and Equipment & Fixed Assets
are flagged `cpaAttentionFlag: true` and called out in the dashboard and PDF — the app reports
recorded amounts only; deduction eligibility and adjustments are left to your CPA. Businesses
can add their own categories from **Categories** in the nav.

**Tax Reports** → pick a business and year → preview on-screen → **Download PDF**. The PDF
includes the business name, reporting period, grand total, category totals, the full itemized
ledger with receipt counts, and a separate "needs review" section — with repeating column
headers and page numbers on every page (`src/server/pdf/taxReportPdf.ts`).

### Reconciling against a bank statement

**Reconcile** in the nav → pick the date range your bank statement covers → check off each
expense as you confirm it against the statement. Each checkbox saves immediately
(`PATCH .../expenses/:id/reconcile`) and only ever touches `Expense.reconciled`/`reconciledAt` —
it never recomputes status or review reason, so reconciling can't accidentally un-post an
expense or change its category. Unchecking clears `reconciledAt`. The main **Expenses** list
shows a Reconciled column for the same flag, and its filters (and `list_expenses` over MCP)
accept `reconciled=true|false` alongside the existing date/category/status/search filters.

By default the Reconcile page only shows expenses that **aren't** reconciled yet — a "Show
already-reconciled too" checkbox reveals the rest if you need to double back. Checking a box
removes that row from the default view immediately, so a long reconciliation pass visibly
shrinks down to what's left, rather than just greying rows out.

**Reconciliation sessions** let you name which account a batch of checkmarks came from. Start
one (`POST .../reconciliation-sessions` with an `accountName`, e.g. "Chase ...0745") from the
dropdown at the top of the Reconcile page, or pick an existing one to keep adding to it. While a
session is selected, every checkbox you tick sends that session's id along, which stamps
`Expense.reconciledSessionId` — so later you (or an MCP client, via `list_expenses` with
`reconciledSessionId=...`) can see exactly which expenses were matched under which account.
`ReconciliationSession` only records `businessId`/`accountName`/who started it/when — it has no
notion of "closed," since the whole point is that you can resume one across multiple visits.
Because the default view already hides anything with `reconciled: true` regardless of which
session set it, starting a **new** session (a different account, or just a fresh pass) naturally
only ever shows what nobody has reconciled yet — nothing special has to carry over between
sessions for that to be true. Unchecking an expense always clears `reconciledSessionId`, even if
you're not currently in the session that originally reconciled it, so it never stays attributed
to a session it's no longer marked reconciled under.

## 7. MCP connector

`src/app/api/mcp/route.ts` exposes a stateless Streamable HTTP MCP endpoint at `/api/mcp`,
authenticated by a bearer API key (mint one at **MCP Keys** in the nav — the plaintext is shown
once). Every tool call re-runs the exact same `requireMembership` check the web app uses, so an
MCP client can never see or act on a business its key's user doesn't belong to.

Read tools:

- `list_businesses` — every business the caller belongs to
- `list_categories` — a business's categories (id, name, system/custom, CPA-attention flag) —
  call this before `create_expense`/`update_expense` to resolve a `categoryId` by name; there's
  no other way to look one up, and leaving it out just defaults to Uncategorized
- `get_drive_status` — whether a business has completed Drive OAuth, and which folders (inbox,
  backup) are configured. Call this before relying on the verified attach path below: a
  connection existing is not enough on its own (see the note right after it).
- `list_expenses` — expenses for a business, with date/category/status/reconciled/
  reconciliation-session/text-search filters
- `start_drive_import` — starts a Drive inbox import for a business; if `folderId` is passed it
  must match that business's already-configured inbox folder (verified, never trusted blindly)
- `get_import_status` — counts and per-item detail for an import batch
- `list_review_items` — expenses pending review and why
- `get_totals` — posted totals / monthly / category breakdown for a date range

Write tools:

- `create_expense` — records a new expense (same validation and USD/currency-review rules as
  manual entry in the app). Takes an optional `receiptDriveLink` — a Drive share link or bare
  file id.
- `update_expense` — edits an existing expense; status is recomputed from the result exactly as
  it would be from an edit in the app.
- `attach_receipt_to_expense` — links a Drive file (link or bare id) to an expense that already
  exists, for attaching a receipt you find after the fact.
- `delete_expense` — permanently deletes an expense (e.g. a duplicate found while reconciling
  receipts). Requires `expectedMerchant`/`expectedAmount` matching the expense's current values
  exactly (as `list_expenses` reports them) — the call is refused, nothing deleted, if they don't
  match, so a wrong or hallucinated `expenseId` can't silently delete the wrong row. A receipt
  that was attached to the deleted expense is **not** itself deleted, only unlinked.

All four go through `src/server/expenseService.ts`/`src/server/receiptLinkService.ts` — the
exact same functions the web app's manual-entry and receipt flows use — so there's exactly one
place currency-routing, category validation, and dedup rules live, not a second copy for MCP.

#### Verified vs. unverified Drive links

`receiptDriveLink`/`attach_receipt_to_expense` behave differently depending on whether the
**business** has a completed Drive OAuth connection (`DriveConnection` row), not whether the
caller or the file's owner does:

- **Verified** (business has a Drive connection): the file is fetched once through that
  connection, to confirm it's real, read its bytes for dedup against receipts ingested any other
  way, and (per `DRIVE_RECEIPT_MODE` from §2) optionally store a copy. If the fetch fails — most
  often because the file isn't inside a folder this app's Drive connection was granted access to
  — the tool call fails with an error saying so, rather than silently degrading.

  **A completed connection does not mean every file the connected account owns is reachable.**
  Under the `drive.file` scope (§4), the app can only read files it created itself, files
  explicitly handed to it through the Google Picker, and files living inside a folder that was
  itself granted that way — the business's configured inbox or backup folder, not just any
  folder of the same name. Copying a receipt into some other folder in the same Drive account,
  even one named for this business, does **not** make it reachable. Call `get_drive_status`
  first to see which folders are actually configured, and put (or move — a Drive *move* keeps
  the file id, so an existing link still resolves; a "make a copy" creates a new id and needs a
  new link) the file into one of them before attaching.
- **Unverified** (business has no Drive connection at all): the link is accepted on parsing
  alone — hostname must be `drive.google.com`/`docs.google.com` (or a bare file id), and a file
  id must be extractable — with **no network call to Drive whatsoever**. The receipt is stored
  with `storageKey: null`, a generic `application/octet-stream` mime type, `fileSizeBytes: 0`,
  and a dedup hash derived from the file id alone (so attaching the same unverified link twice
  still collapses to one receipt, even though the bytes were never read). This exists so a
  business can get receipts attached and categorized by an AI model over MCP before anyone has
  gone through the Drive OAuth/Picker flow for that business — at the cost of no byte-level
  verification that the file is real or still accessible, and no OCR-derived auto-fill from it.
  Once the business completes a real Drive connection, every subsequent attach automatically
  uses the verified path; existing unverified receipts are left as they are.

In-app receipt preview (the modal opened from a receipt link) works the same for both — it
points an iframe at the Drive file's `/preview` URL — except that an unverified link's embed can
fail if the file isn't actually shared with anyone who can view it, since nothing ever checked.

### Connecting a client

Point an MCP-capable client (Claude, ChatGPT, etc.) at `https://your-app/api/mcp` with header
`Authorization: Bearer <your mcp key>`. Drive and OCR credentials stay server-side — the MCP
client never sees or needs them.

## 8. Testing

```bash
npm run typecheck   # tsc --noEmit
npm run lint         # eslint
npm run build        # next build (production build)
npm test             # vitest run, against a real local Postgres test database
```

`npm test` needs a running Postgres reachable at the `DATABASE_URL` in `.env.test`, migrated
with `DATABASE_URL=... npx prisma migrate deploy`. All tests run against **fixtures**, with
no live Google Drive or OCR credentials:

- OCR/text-extraction fixtures render a real PDF (via `pdfkit`) and, for "photo" tests,
  rasterize it to a real PNG (via `pdf-parse`'s page renderer) — so OCR genuinely runs, fully
  offline, in CI.
- Drive is exercised through `FakeDriveClient`, an in-memory implementation of the same
  `DriveClient` interface the real Google-backed client implements.

### What's verified (fixtures only, no live credentials)

- Two businesses stay fully separate: expense lists, dashboards, backups, PDFs
  (`tests/tenantIsolation.test.ts`, `tests/reporting.test.ts`)
- A user who belongs to only one business gets `403` hitting the other business's data via the
  web API (`tests/apiRoutes.test.ts`) *and* via MCP tool calls
  (`tests/tenantIsolation.test.ts`)
- Importing the same Drive file twice, and uploading that same file through the app, all
  collapse to one expense (`tests/receiptPipeline.test.ts`, `tests/driveImport.test.ts`)
- A blurry/unreadable receipt, a billed-to business-name conflict, and a non-USD receipt all
  route to review instead of guessing (`tests/receiptPipeline.test.ts`)
- A hard processing failure is retryable, and only failed items can be retried
  (`tests/receiptPipeline.test.ts`)
- Backing up two businesses, then restoring both from their downloaded snapshots into fresh
  workspaces, preserves amounts, categories, notes, pending items, and receipt links
  (`tests/backupRestore.test.ts`)
- A partial backup failure leaves the previous successful snapshot fully intact and
  independently restorable (`tests/backupRestore.test.ts`)
- An expired/missing stashed restore upload fails cleanly with no half-restored business ever
  becoming visible (`tests/backupRestore.test.ts`)
- Dashboard and tax-report totals reconcile to the ledger, including a refund (negative amount)
  (`tests/reporting.test.ts`)
- A multi-page tax report PDF has repeating column headers and page numbers
  (`tests/reporting.test.ts`)
- Inbox/backup folder overlap (same folder, nested folder, ancestor folder) is rejected
  (`tests/driveImport.test.ts`)
- Reference-mode Drive receipts (no stored copy) work end to end — ingest, backup, restore, and
  the download route returning a Drive link instead of a signed URL — and `DRIVE_RECEIPT_MODE=copy`
  restores the original always-store-a-copy behavior (`tests/driveReceiptMode.test.ts`)
- MCP `create_expense`/`update_expense`/`attach_receipt_to_expense` work end to end, including
  the same cross-method dedup as uploads/imports and the same 403 for a business the caller
  doesn't belong to (`tests/driveReceiptMode.test.ts`)
- MCP `list_categories` resolves a real `categoryId` an MCP caller can pass to `create_expense`,
  and is membership-gated like every other tool (`tests/driveReceiptMode.test.ts`)
- Drive connections are fully isolated per business (even across two businesses the same user
  owns): disconnecting one never touches another business's connection or folder mappings, and
  only an OWNER can disconnect or start a new connection (`tests/driveConnectionPerBusiness.test.ts`)
- MCP `get_drive_status` reports connection state and configured folders accurately (including
  the disconnected/no-folders case) and is membership-gated
  (`tests/driveConnectionPerBusiness.test.ts`)
- Unverified Drive links (no Drive connection on the business): link parsing accepts Google
  hosts/bare ids and rejects everything else, attaching one makes zero network calls, the same
  link attached twice still dedupes, attaching automatically upgrades to the verified fetch-based
  path once a connection exists, and a business with no fetchable receipt bytes still backs up
  (with `skippedReceiptCount`) and restores (metadata-only, no stored copy)
  (`tests/unverifiedDriveLinks.test.ts`)
- The web app's own "paste a Drive link" field (Add/Edit expense) attaches unverified without a
  connection, switches to the verified fetch path once one exists, the attached receipt's
  download route resolves to a working preview URL, and it's membership-gated like every other
  business-scoped route (`tests/webReceiptLinkAttach.test.ts`)
- Reconciling an expense stamps/clears `reconciledAt` correctly, is membership-gated (403) and
  business-scoped (404 for the wrong business's expense id), and the expenses list endpoint's
  date-range and `reconciled` filters work together, the way the Reconcile page relies on
  (`tests/reconciliation.test.ts`)
- Reconciliation sessions: creating one and checking an expense off under it stamps
  `reconciledSessionId` (and the session's own reconciled count), unchecking clears that link
  even outside the original session, a session id from a different business is rejected without
  touching the expense, and a fresh session's default (`reconciled=false`) view correctly
  excludes what a prior session already reconciled (`tests/reconciliation.test.ts`)

### Live checks that still need real credentials

These were verified by code review and by the fixture tests above exercising the exact same
code paths through `FakeDriveClient`/`DriveClient`, but **not** against the real Google API,
since this environment has no Google OAuth client configured:

1. The actual OAuth consent screen round trip (`GET /api/drive/oauth/start` →
   Google → `GET /api/drive/oauth/callback`) — needs a real `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`.
2. Listing/downloading real files from a real Drive folder, and uploading/verifying real backup
   files to a real Drive folder — needs a connected Google account.
3. End-to-end restore from a ZIP actually downloaded from Drive's web UI (the fixture test zips
   a `FakeDriveClient` folder with the identical structure Drive produces, but hasn't gone
   through Drive's own "download as ZIP" feature).
4. The Google Picker folder-selection flow itself (`src/lib/googlePicker.ts`) — confirmed by
   production testing that pasting a folder ID does *not* work under `drive.file` scope (Google
   returns 404), which is what motivated building Picker in the first place, but the Picker
   integration's own correctness (script loading, the picker dialog, the selection callback)
   needs a real browser with a real Google account to verify — it can't be exercised by
   `FakeDriveClient`, which only stands in for the Drive REST API, not Picker's separate
   browser-side library.

Everything else — all permission/authorization logic, the extraction/parsing pipeline, dedup,
backup/restore mechanics, PDF generation, and MCP — runs the same code against real data either
way and is covered by `npm test`.

## Known limitations / follow-ups

- OCR accuracy on handwriting or very low-quality photos is limited to what Tesseract can do;
  `extractTextFromFile` (`src/server/textExtraction.ts`) is the single place to add a cloud
  vision provider as a second pass if needed later.
- A restore that fails after receipt files have been written to object storage (but before the
  database transaction commits) can leave orphaned files under a business id that was never
  created. They're harmless (nothing references them) but a periodic storage sweep comparing
  object-storage prefixes against existing business ids would reclaim them.
