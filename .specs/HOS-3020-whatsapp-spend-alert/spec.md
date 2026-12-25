---
title: Monthly WhatsApp (Meta) spend alert
linear: HOS-3020
statusSource: linear
created: 2026-12-25
type: feature
areas:
  - api
  - admin
  - db
  - billing
---

# Monthly WhatsApp (Meta) spend alert

## 1. Summary

Warn the owner when the Meta spend of the Hospeda WhatsApp Business account
(WABA 1327940372830212, billed in USD) crosses a monthly threshold, by email and
with a notice in the admin app.

## 2. Problem

A card is loaded on the WABA and Meta offers no spend cap or alert. Expected spend
today is about zero (only replies inside the 24 h window). A code change, a
template message or a Meta price change would only show up on the card statement.

## 3. Goals

- G-1 Know the estimated Meta spend of the current Argentina calendar month.
- G-2 Fire each configured threshold (USD 5, 10, 50) once per month: email and admin notice.
- G-3 Thresholds, per-category prices and recipients editable from the admin.

## 4. Non-goals

- NG-1 No automatic brake: nothing stops any message (owner decision, 17/12/2026).
- NG-2 No call to Meta's analytics API (see OQ-2).
- NG-3 No change to the per-person cost report (`/cost-report`, HOS-2185).

## 5. Current baseline

- `whatsapp_outbound_message` stores `kind`, `status`; its `category` is always `service`.
- The webhook status schema does not read `pricing`; nothing stores it.
- With `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` off the webhook stores nothing.
- Outbound rows are matched by `wamid`, so messages sent outside our code (templates
  sent from WhatsApp Manager, another tool) have no row.

## 6. Proposed design

### 6.1 User stories

- US-1 As the owner I get an email the first time the month's spend reaches each threshold.
- US-2 As the owner I see a notice when I enter the admin while a threshold is crossed.
- US-3 As the owner I change thresholds, prices and recipients without a deploy.
- US-4 As the owner I learn that Meta is charging for a category with no price loaded.

### 6.2 Cost source

Primary source: the `pricing` object Meta puts on status callbacks
(`billable`, `category`, `type`), present on the `sent` callback and on one of
`delivered`/`read`. Every status is recorded in a new table, keyed by a SHA-256 of
the `wamid` (a `wamid` embeds the phone number), including statuses of messages our
code did not send, and also while the assistant flag is off.

Meta does not send amounts, so spend is an **estimate**:
`sum(billable and delivered messages of the month, per category) * price of the category`.
Meta charges on delivery, so a message only counts once a `delivered` or `read`
status was seen. The free service tier and free entry points arrive as
`billable: false` and cost nothing.

Prices are admin data (`platform_settings`), never code constants. None are seeded
(OQ-1). So that an empty price table cannot silence the safety net, a billable
message whose category has no price raises its own alert, once per month.

### 6.3 Cron

`whatsapp-spend-alert`, hourly at `:41`, under the cron advisory lock. It computes
the month's spend, inserts one row per newly crossed threshold (unique per month
and threshold), then sends the email of every row not yet sent. A failed send is
retried on the next run. During the first two days of a month it also evaluates the
previous month, so late callbacks and the last hour of the month are not lost.

Added to `schedules.manifest.ts`, `HEALTHCHECKS_MONITORED_JOBS` and
`docs/billing/cron-monitors.md`.

### 6.4 Email

`ADMIN_SYSTEM_EVENT` notification, one per crossed threshold. Recipients: the
setting's `recipients`; when empty, `HOSPEDA_ADMIN_NOTIFICATION_EMAILS` (the list
every other ops alert uses). Also captured in Sentry.

### 6.5 Admin settings

`platform_settings` key `whatsapp.spendAlert`, read and written through the existing
`/api/v1/admin/platform-settings/{key}` endpoint, gated by `AI_SETTINGS_MANAGE` (the
permission of the AI usage and WhatsApp cost reports).

## 7. Data model / contracts

```text
whatsapp_message_pricing
  id uuid pk, wamid_hash varchar(64) unique, category varchar(32) null,
  billable boolean null, pricing_type varchar(32) null,
  delivered_at timestamptz null, created_at, updated_at

whatsapp_spend_alert
  id uuid pk, month varchar(7) (YYYY-MM, Argentina), threshold_micro_usd bigint
  (0 = billable messages without price), spend_micro_usd bigint,
  unpriced_messages integer, email_sent_at timestamptz null, created_at
  unique (month, threshold_micro_usd)

whatsapp.spendAlert = {
  thresholdsMicroUsd: number[],            // seeded 5, 10, 50 USD
  pricesMicroUsd: Record<category, number>, // seeded empty
  recipients: string[]                      // seeded empty
}
```

Money is integer micro-USD, as in the AI cost reports.

`GET /api/v1/admin/whatsapp-assistant/spend` (`AI_SETTINGS_MANAGE`): month,
estimated spend, billable and unpriced counts, breakdown per category, thresholds
and the alerts fired this month.

Carriles: structural migration for the two tables; a required seed data-migration
plus required seed that insert the setting only when absent.

## 8. UX / UI behavior

- Admin page `/ai/whatsapp-spend`, next to "AI usage" in the AI sidebar: month
  summary, breakdown, fired alerts, and the settings form (amounts typed in USD).
- A banner under the header on every admin page, for users with
  `AI_SETTINGS_MANAGE`, while the current month has a fired alert, linking to the
  page. It can be closed for the browser session.
- Texts in es, en, pt. The email follows the language of the other ops emails.

## 9. Acceptance criteria

- AC-1 A status callback with `pricing` stores category, billable and type, also with the assistant flag off.
- AC-2 `delivered` and `sent` callbacks of one message, in any order, count it once.
- AC-3 A non-billable or undelivered message adds no spend.
- AC-4 Crossing USD 5 sends one email; further runs in the month send none. Crossing USD 10 sends one more.
- AC-5 A new month starts again from zero.
- AC-6 A billable category without price raises one alert per month.
- AC-7 A failed email is retried on the next run.
- AC-8 Thresholds, prices and recipients changed in the admin apply on the next run.
- AC-9 The banner shows only with a fired alert and the permission.
- AC-10 Re-running the seed or data-migration never overwrites the owner's values.

## 10. Risks

- R-1 The estimate differs from Meta's invoice (volume tiers, taxes, timezone of the billing month).
- R-2 Spend is only seen for callbacks that reach the webhook of the environment that reads it.
- R-3 Until prices are loaded the USD thresholds cannot fire; only the unpriced alert does.

## 11. Open questions

- OQ-1 Which price per category to load? (a) Leave empty, the owner loads them from
  Meta's rate card in the admin (**implemented, recommended**). (b) Seed the current
  Argentina rates in a follow-up data-migration once the owner confirms them.
- OQ-2 Use Meta's `pricing_analytics` for billed amounts? (a) Not now, keep the
  estimate (**recommended**). (b) Follow-up reading the WABA analytics; needs a token
  with `whatsapp_business_management` and the WABA id.
- OQ-3 Recipient: the owner sets `qazuor@gmail.com` in the admin setting, or relies on
  the `HOSPEDA_ADMIN_NOTIFICATION_EMAILS` fallback.

## 12. Implementation notes

Tests: unit tests for the spend computation and the cron (dedup, retry, unpriced,
month boundary), webhook ingestion tests for `pricing`, a model integration test
for the upsert and the unique claim, seed test for insert-if-absent, admin tests
for the banner and the form.

## 13. Linear

Canonical tracking:
HOS-3020
