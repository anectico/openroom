# Operations and members

Every owner action is one operation in `src/lib/operations/`. The REST API, the OpenAPI document and
MCP and the CLI are generated from the registry in `src/lib/operations/index.ts`; admin pages
call the same operations.

## Declaring an operation

`defineOperation` takes:

- `name` (snake case, also the MCP tool and OpenAPI `operationId`) and a one-line `summary` written for
  an agent;
- `role`, the lowest role allowed (`observer` < `admin` < `owner`);
- `http`, the REST method and path, with `{param}` path parameters merged into the input;
- `input` and `output` Zod schemas (GET inputs come from the query string, so numbers use
  `z.coerce` and booleans `z.stringbool`);
- `destructive`, for actions that need `confirm: true`: it returns the sentence that says exactly what
  would change, which the caller gets as a 409 `confirmation_required` answer (with `wouldChange`)
  first. It may return `null` when this particular input needs no confirmation, and the operation
  then runs at once (`update_link_defaults` does this when no active link would change);
- `audit`, the target and an allow list of detail fields. Never put emails, names, labels or tokens in
  the detail. Every operation that is not a GET must have one; the registry refuses to load otherwise.

`execute()` checks the role, validates the input, asks for confirmation, runs the operation, validates
the output and writes the audit entry. Throw `OpError(status, code, message)` for expected failures.
Authorization reads the current member and API-key state again when execution begins. Operations
that prepare credentials, links, logos, uploads or storage asynchronously also recheck authorization
before saving their result. A canceled invite or removed member cannot regain a pending credential.

## REST

`/api/v1/<path>` takes `Authorization: Bearer <API key>` and JSON bodies with
`Content-Type: application/json`. Errors are `{ "error": { "code", "message" } }`. The OpenAPI
document is at `/api/v1/openapi.json`.
OpenAPI preserves alternative request bodies, including each email provider's fields. The admin
operation endpoint rejects malformed JSON, null, arrays and other non-object bodies with 400.

## Members and sign-in

Better Auth (`src/lib/server/auth.ts`) holds members, sessions, passwords and API keys:

- Public sign-up is off. Members are created by the owner seed (`ADMIN_EMAIL`) and by `invite_member`,
  through Better Auth's internal adapter; the invite is a one-time `reset-password:` verification
  value valid 7 days, opened at `/admin/invite/<token>`.
- Better Auth routes that would change members or keys outside our operations are disabled
  (`disabledPaths`), and the role is our own `user.role` column, which no Better Auth route can set.
- An API key is checked only on `/api/v1/` and `/mcp`; it is never a session on other
  routes. Its role is read from its member on every request, so a role change or removal applies at
  once.
- Removing a member keeps the `user` row as a tombstone (`removed-<id>@invalid`, the real email only
  as an HMAC) and deletes their sessions, password, keys and pending links.
- Password resets, invite acceptance and password changes are written to the audit log.
- Two-factor sign-in is Better Auth's `twoFactor` plugin with authenticator codes and backup codes; the
  emailed-code routes and the route that shows the secret again are disabled. Turning it on or off,
  new backup codes and each backup code used are audited. Trusted browsers are `trust-device-`
  verification rows; changing or resetting the password, turning two-factor off or an owner's
  `reset_member_two_factor` deletes them. The code is asked for only at password sign-in; API keys do
  not use it.
- Apps sign in to `/mcp` through Better Auth's `@better-auth/oauth-provider`: authorization code with
  PKCE, open client registration and opaque tokens, with one scope (`openroom`) and one resource
  (`<ORIGIN>/mcp`). `src/lib/server/connected-apps.ts` checks a token on each request against its
  consent row, so deleting the consent (`disconnect_app`, a password change or reset, `clearTwoFactor`)
  ends access at once; `execute()` checks it again before the operation runs. The routes for managing
  clients and consents are disabled, because the operations do that.
- Anyone can register an app, so its name is untrusted: the consent page shows where the code goes.
  Registrations are limited to 10,000 bytes and 5 a minute per address; at most 1,000 unapproved apps
  are kept, for 30 days. The daily `apps.cleanup` job removes expired tokens and dead connections.
- Tokens are stored as SHA-256 hashes. App secrets are encrypted with `OPENROOM_SECRET_KEY` and
  re-encrypted when it is rotated.
- SvelteKit refuses form posts without an `Origin` header. Apps call the token and revoke routes from
  their servers without one, so `src/server/index.ts` fills it in for those two paths only. They take
  no cookies; a request with a foreign `Origin` is still refused.
- The sign-in and consent pages use `Cross-Origin-Opener-Policy: unsafe-none` during a connection, so
  an assistant that opens them in a popup can see it finish.
- Rate limits read the client IP from `x-openroom-ip`, which our server sets on every request from
  `ADDRESS_HEADER`/`XFF_DEPTH` or the socket, overwriting anything the client sent.

On the server, `openroom-server reset-password <email>` prints a one-time link (valid 24 hours) and
`openroom-server create-api-key <email>` prints a new key, so an agent can start without the admin
pages. `openroom-server reset-two-factor <email>` turns two-factor sign-in off and ends that member's
sessions.

## The audit log

`audit_log` is insert only: triggers reject `UPDATE` and `DELETE`. It has no foreign keys, so deleting
rooms or removing members never touches it.

## Rooms, folders and files

Folders and files share one order per parent; `roomTree()` numbers them depth first (1, 1.1, 1.2), and
`place()` rewrites the positions of a parent's children after every move. A file's `kind` (`pdf`,
`image`, `video` or `download`) comes from its current version's content type, which is detected from
the bytes, never from the name; SVG and anything unknown are download-only.

Stored objects are reference counted in `objects`. Deleting a file, folder or room releases its
versions' objects (refcount 0 and `released_at`); the stored bytes stay until the clean-up after the
retention window, so a restored database still finds its files. A frozen room refuses every change.

## Search inside documents

The `documents.index` job (`src/lib/server/document-search.ts`, heavy lane) runs after each PDF upload
and every hour, 20 documents at a time, so an updated install reads its older documents by itself. A
worker thread extracts each page's text with pdf.js, up to 100 MB of PDF and 5 million characters, and
`document_pages` keeps it per stored object, so duplicated rooms share it. `document_text` is an SQLite
FTS5 index over that table, kept in step by triggers. `objects.text_indexed_at` marks an object as read,
even when it held no text or could not be parsed; a storage failure leaves it unmarked for the next run.
`search_documents` returns only current versions of files that still exist. The text of a deleted file
stays in the database until its object is removed at the end of the retention window, like the bytes.
User input is reduced to quoted words before it reaches FTS5, so it cannot use query syntax.

## Uploads

1. `create_upload` checks the role, the target room, the size limit (5 GB by default, setting
   `uploads.max_bytes`) and free disk space, and returns a one-time URL, valid 24 hours.
2. The client sends the whole file to that URL as one `PUT` with
   `Content-Type: application/octet-stream`. Our server handles `/upload/` before SvelteKit, so the
   2 MB body limit never applies; it counts the bytes, hashes them and writes straight to the final
   key under `storage/files/`. One `PUT` at a time per upload; a failed one is sent again from the
   start. In `npm run dev` the same handler runs as a SvelteKit route.
3. `finish_upload` compares the SHA-256 with the one given (if any), detects the type and creates the
   file or the new version.

Finishing must happen before the upload expires. A checksum supplied at creation remains binding;
an additional checksum at finish must agree too. File-request uploads have the same expiry rule.

The `uploads.cleanup` job removes expired, unfinished uploads and their partial files every hour.

## Links and blocks

A link's address is `/r/<token>` with a 256-bit token, stored as a SHA-256 hash for lookup and
encrypted for members to copy; `new_link_address` replaces it and kills the old one. Link operations
need the admin role, because an address is a way in, so observers never get one.

A link stores only the settings it overrides; everything else follows the room's link defaults, so a
change to the defaults reaches every link that does not override it. `resetSettings` stops
overriding. NDA can be required only once the room has NDA text.

Allow and block entries are emails or domains (`fund.com`, `@fund.com`), normalised to lower case and
punycode; a domain also covers its subdomains. Block entries for emails are stored as an HMAC, with
the email kept only for display, so a block keeps working after the investor is erased and can still
be removed by typing the email. The install-wide list (`add_blocks`, `remove_block`) applies to
every room; per-link blocks are set with the link.

Revoking is final. `revoke_all_links` revokes every link of a room and needs `confirm: true`.

Duplicating a link is `create_link` with the source link's audience, group and overrides; the admin
editor leaves out the password, a past expiry and blocks on erased investors, and the new link gets
its own address.

`update_link_defaults` takes `confirm`. When the change touches a protection setting
(`verifyEmail`, `requireNda`, `watermark`, `screenshotProtection`, `downloads`) that active,
unexpired links inherit, it first answers 409 `confirmation_required` and names those links in
`wouldChange`; other changes apply without confirmation.

`get_viewer_access` (observer) lists, for one investor, every link whose allow list names their
email or domain or that they visited, with room, status, how they are allowed, group, block and last
visit, plus install-wide blocks that match them. `remove_viewer_from_link` (admin, needs confirm)
stops one investor entering through one link: it deletes their email entry from the allow list when
other entries remain (or the link is open); when they would still be allowed (an open link, a
domain entry, or theirs was the only entry) it blocks their email on that link. Their sessions on
the link end at once, and the audit entry records the link and what changed.

## Email

`src/lib/server/email.ts` sends through Resend, the Cloudflare Email Sending REST API or SMTP (Nodemailer). The configuration comes from the
environment (`EMAIL_FROM` with the selected provider’s credentials) or, when those are not set, from the
settings table, where API keys, tokens and SMTP passwords are encrypted and never returned. Every email
goes through the `email.send` job, which retries five times; the job's payload is cleared when it
finishes. A daily cap (90 by default, a general setting) counts `email.send` jobs of the last
24 hours. All email text lives in `src/lib/server/email-copy.ts`.

Emails sent today: member invites (`invite_member` and `resend_invite` with `sendEmail`, on by
default; the link is always returned too) and password resets from the sign-in page, which answer the
same way whether or not the email is a member. `test_email` sends at once and reports the provider's
answer.

## Admin pages

The pages under `src/routes/admin/` load data with `runOp()` (`src/lib/server/http/admin.ts`) and
change it through `POST /admin/api/<operation>` with JSON, the same operations as the REST API, run as
the signed-in member. `src/lib/admin/op.ts` holds the client helpers; `DangerAction.svelte` shows the
server's own description of a destructive change before confirming it; uploads run through the queue
in `src/lib/admin/uploads.svelte.ts` (one file at a time, progress, retry, whole folders).

Dropped native directories are read to completion, including repeated directory-reader batches and
empty folders. The destination is the folder selected when dropping. Picker uploads use relative
file paths; both paths call the same folder and upload operations and skip hidden entries.

`get_attention` (observer, `GET /attention`, optional `roomId`) feeds the overview's Needs attention
card and the room tab counts: conversations where the investor wrote last, open file requests that
are overdue or have uploads, and active links never opened, sent or created more than two days ago.
Frozen rooms are left out. Its `text` fields include investor emails, which are outside data.
`get_nda` returns `requiredByActiveLinks`, the number of active links that require the NDA.

`get_viewer` returns per-file `versions` with page timing and watched video ranges across that
investor's sessions. The same output schema drives the admin drill-down, REST, MCP and generated CLI.
Room activity version lists respect time/link/group filters; video coverage counts distinct viewers
instead of visits. File deletion removes that file's live activity with its versions.

## Duplicating a room and the index

`duplicate_room` copies folders, files (new rows pointing at the same stored objects, whose reference
counts go up, so nothing is copied on disk and deleting either room keeps the other's files), groups
with their permissions, link defaults, the current NDA text and branding. It never copies links,
investors, activity, questions, FAQ or file requests.

`export_room_index` writes the numbered index of folders and files as CSV (cells that start with a
formula character are escaped) or PDF, kept 24 hours like other exports. A line Helvetica can show uses
it; any other line uses Noto Sans, embedding only the letters needed, which covers Latin, Cyrillic, Greek,
Vietnamese and Devanagari. Other scripts, such as Arabic, Hebrew, Chinese, Japanese and Korean, show as
`?`; the CSV holds every name in full.

## Freeze and archive

`freeze_room` (admin, with confirmation) revokes every link, closes open file requests and makes the
room read only for good; only its retention (`set_room_retention`, 2 years by default) and deletion
still work. The `export.archive` job then builds a zip under `exports/archive/<room>/<time>.zip`:
`files/` with every current version numbered as in the room, `index.pdf` and `index.csv`,
`audit-log.csv`, `questions.csv`, `faq.md`, `activity/*.csv`, `nda-acceptances.csv`, a README and
`manifest.sha256` (`sha256sum -c manifest.sha256` checks every entry). Members download it from the
room's banner, `/admin/rooms/<room>/archive`, or `/api/v1/rooms/<room>/archive/download` with a key.
If the build fails (for example, the disk is full), `retry_room_archive` or the banner's "Try again"
builds it again. Deleting a room expires its exports and archive at once.

When the retention period ends, the daily retention job deletes the room's reads and events and the
archive; NDA acceptances stay. `set_room_retention` refuses a period that has already ended, so a
retention change never deletes them at once.
