# Supabase sync foundation

The migration in `supabase/migrations/20260606000000_mizan_sync_foundation.sql`
is an additive staging foundation. It does not alter the existing Neon schema,
copy owner data, or switch the web app's database connection.

## Tables and privacy boundary

- `profiles` is keyed by the Supabase Auth user ID. Daily usage sync starts
  disabled, including for accounts that existed before the migration.
- `devices` records an owner-scoped Android or web device. A revoked device
  remains visible to its owner but cannot submit usage events.
- `daily_usage_events` accepts only an idempotency UUID, device ID, local date,
  timezone, broad category, and total minutes. It has no app name, package name,
  URL, or foreground-app field.

The client generates a stable `event_id` when adding a summary to its local
outbox and reuses it on every retry. The `(user_id, event_id)` primary key makes
replay idempotent. Each submitted row represents a daily total for one category;
there can be only one such row per device, date, and category. Multiple device
rows can be aggregated by owner and date for reporting.

## Access controls

RLS is enabled on all three tables. Authenticated users can only read or change
their own profile and devices. Usage events are readable/deletable by their
owner and insertable only when the owner has opted in and the referenced device
belongs to that user and is not revoked. There is intentionally no update
policy for usage events; clients should submit immutable events with stable
IDs. The service-role key must never be embedded in the web client or APK.

The profile trigger creates a default-off profile for new Auth users; the
backfill does the same for existing staging Auth users. The trigger uses a
fixed empty search path and fully qualified table names.

## Rollback files

Reversal SQL for the Phase 1 migrations lives in `supabase/rollbacks/`, not in
`supabase/migrations/`. Keeping it outside the migrations directory is required:
the Supabase CLI applies every timestamped file under `supabase/migrations/`, so
a rollback placed there would run immediately after its forward migration and
undo it.

## Staging status and verification

The migration has been applied to the dedicated `Mizan Staging` project in
`eu-central-1`. The three tables and RLS flags were verified; a two-user
transaction confirmed owner-scoped reads, default-off consent, and that
opted-out or revoked devices cannot insert events. Test rows were rolled back.
Supabase's security advisor initially found that the trigger functions were
still executable by API roles; a follow-up migration explicitly revoked those
grants, and the security advisor then returned no findings.

Do not apply this migration to production. No legacy Neon data was copied, and
the app's OTP/API calls have not yet been exercised against a real owner Auth
account. Before any production migration, test duplicate-event replay,
account/device deletion, backup/restore, and the complete two-app sync flow.

The current app still uses Neon + Drizzle for its existing tables. The migration
does not move old data, calculate XP, or change the production auth/database
mode. The Android app must keep device-level usage details local and enqueue
only the explicitly consented category totals.

## Staging HTTP endpoints

The versioned API accepts Supabase access tokens in the `Authorization: Bearer`
header; it does not accept the legacy passcode cookie or a service-role key.
Both routes reject unknown JSON fields, and usage uploads are limited to 100
events per request.

- `POST /api/v1/devices`: `{ "deviceId": "<uuid>", "label": "...", "platform": "android" }`
- `POST /api/v1/sync/push`: `{ "ops": [{ "opId": "<uuid>", "entity": "...", "entityId": "...", "opType": "...", "payload": {}, "origin": "android", "deviceId": "<uuid>", "revision": 1, "clientUpdatedAt": "<ISO-8601>", "deletedAt": "<ISO-8601>" | null }] }`; push is idempotent per `opId`, so the Android client marks the whole batch synced after any successful response.
- `GET /api/v1/sync/pull?cursor=<lastServerSeq>&limit=100`
- `POST /api/v1/sync/ack`: `{ "deviceId": "<uuid>", "lastServerSeq": 42 }`
- `GET /api/v1/sync/consent` and `PATCH /api/v1/sync/consent`: read or set `{ "enabled": true }`; consent is off by default.
- `POST /api/v1/sync/usage`: `{ "deviceId": "<uuid>", "events": [{ "eventId": "<uuid>", "localDate": "YYYY-MM-DD", "timezone": "Africa/Cairo", "category": "focus", "minutes": 25 }] }`

Timestamps on the sync endpoints are ISO-8601 strings, never epoch milliseconds.
The Android client registers its device with `POST /api/v1/devices` before
push/pull/ack; registration does not reactivate a revoked device.

Registration is owner-scoped and does not silently reactivate revoked devices.
Usage acceptance and consent are enforced again by Postgres RLS; replaying the
same event ID reports it as a duplicate rather than inserting it twice. These
endpoints still need an owner Auth account and end-to-end testing before they
can be enabled in the app.
