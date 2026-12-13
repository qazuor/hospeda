---
title: Weekly What's New newsletter on the recurring engine, and newsletter opt-in by default
linear: HOS-2940
statusSource: linear
created: 2026-12-08
type: feature
areas:
  - api
  - web
  - admin
  - content
  - db
blockedBy:
  - HOS-2637
  - HOS-2639
smoke:
  - status-needs-smoke-staging
---

# Weekly What's New newsletter on the recurring engine, and newsletter opt-in by default

> Every question in section 11 was decided by the owner on 2026-12-08. Section 11
> is the record; sections 1-10 reflect it.

## 1. Summary

Owner requests (2026-12-08):

1. **Weekly What's New digest.** Once a week, if any What's New entry (the catalog
   shown in «Qué hay de nuevo») was published since the last digest, send it as a
   newsletter. Otherwise send nothing.
2. **Opt-in by default.** New accounts start subscribed; existing verified accounts
   are subscribed in bulk. Anyone can unsubscribe at any time.
3. **The newsletter system must work end to end for any newsletter**, not only for
   this digest. The digest is the first template running on the recurring engine
   of HOS-2635, not a job of its own.
4. **Frequency cap: at most 2 newsletter emails per subscriber per 7 days** (was
   effectively 1), for every newsletter.

## 2. Problem

- What's New entries reach only people who open the app.
- Most accounts never get a `newsletter_subscribers` row (only profile completion
  creates one, many skip it, and a refusal is not recorded anywhere).
- The recurring engine (HOS-2635 F2-F4) is fully specified but not implemented, so
  no newsletter can go out on its own today. `scheduled_for` on campaigns is unused.

## 3. Delivery order (owner-approved 2026-12-08)

| Step | Work | Tracked in | Depends on |
|---|---|---|---|
| 1 | **Part A** of this spec: opt-in by default, refusal recording, bulk subscription tooling | HOS-2940 (PR A) | — |
| 2 | Recurring engine **F2**: templates, versions, runs, tick cron, run → campaign | HOS-2637 | — |
| 3 | **F3 minimal controls** only: pause, resume, skip-next, skip-until, end. Review window, approval, reviewers and notices stay in HOS-2638 for later | HOS-2638 (partial) | 2 |
| 4 | **F4**: per-template unsubscribe | HOS-2639 | 2 |
| 5 | **Part B** of this spec: engine extensions (role segmentation, What's New source + watermark, count-based cap) and the What's New template | HOS-2940 (PR B) | 2, 3, 4 |
| 6 | Bulk subscription run on staging, then prod (owner OK in the conversation) | HOS-2940 | 1, 5 deployed |

Part A ships independently. Part B is blocked by HOS-2637 and HOS-2639.

## 4. Goals

- G-1: A weekly What's New newsletter that goes out only when there is new content.
- G-2: Built as generic engine capabilities usable by any template: per-role
  segmentation, a "new since last edition" source, and a count-based frequency cap.
- G-3: Each recipient sees only the entries for their roles (tourist entries go to
  everyone), in their language.
- G-4: New accounts end `ACTIVE` without extra steps, with consent recorded.
- G-5: Nobody who unsubscribed, bounced or complained is ever re-subscribed.
- G-6: A refusal is recorded from now on.

## 5. Non-goals

- NG-1: F3's review window, approval, reviewers and email notices (stay in HOS-2638).
- NG-2: One-off scheduled campaigns via `scheduled_for` (not planned by HOS-2635
  either; separate issue if wanted).
- NG-3: Rewriting legal pages (HOS-2681). This spec only states what the product does.
- NG-4: Changing the What's New modal in the app (it keeps its own role filter).
- NG-5: Channels other than email.

## 6. Current baseline

Verified on `origin/staging` at `abb103c345`.

### 6.1 What's New catalog

- `apps/api/src/data/whats-new/whats-new.ts` (`whatsNewEntries`), schema in
  `packages/schemas/src/entities/whats-new/whats-new.schema.ts`.
- `publishedAt`: ISO datetime or `'on-promotion'` (invisible until the staging →
  main promotion resolves it).
- `roles?`: `HOST, EDITOR, ADMIN, SUPER_ADMIN, VENUE_OWNER, EXPERIENCE_OWNER,
  SPONSOR, USER`; absent/empty = every authenticated role. 10 entries today target
  `USER`.
- Helpers: `apps/api/src/utils/whats-new/whats-new.helpers.ts`
  (`filterEntriesByPublishedAt`, `filterEntriesByRole` at line 51,
  `resolveEntryLocale`).
- It is a static TS array, not a DB entity. No code emails it today.

### 6.2 Newsletter pipeline

- Tables in `packages/db/src/schemas/newsletter/`: `newsletter_subscribers`
  (one row per `(user_id, channel)`, consent fields `consentIp`, `consentUa`,
  `consentVersion`, `source`), `newsletter_campaigns`, `newsletter_campaign_deliveries`.
- Recipients: `NewsletterSubscriberService.getEligibleForCampaign` (~line 1743):
  `ACTIVE`, `localeFilter`, `COALESCE(preferences->>contentType, true)`, soft cap as
  a **window** (`softCapWindowDays`, env `HOSPEDA_NEWSLETTER_SOFTCAP_DAYS`, default 7)
  excluding anyone with any delivery in it.
- Send: `send()` → deliveries → BullMQ worker → Brevo. Unsubscribe: HMAC link,
  `List-Unsubscribe` one-click, Brevo webhook.
- Content types `offers, events, guides, productNews`.

### 6.3 Recurring engine (HOS-2635)

- `.specs/HOS-2635-newsletters-recurrentes/`: F1 done (dynamic blocks, accommodation
  only, closed `entityType × source` enums). F2/F3/F4 specified, decisions closed,
  no code and no tasks yet.
- F2 resolves blocks **once per run** and creates **one campaign per enabled
  locale** (partial unique `(run_id, locale_filter)`), body frozen in
  `resolved_body_json`. No role/segment concept. Soft cap is per template
  `respect | ignore`, with the same template's editions excluded.
- `newsletter_schedules.created_by` is a NOT NULL FK to users.

### 6.4 Subscription at signup

- Better Auth user-create hook (`apps/api/src/lib/auth.ts` ~927-985) only links
  existing guest rows; it never creates one.
- No signup form shows a newsletter checkbox.
- Profile completion (`ProfileCompletion.client.tsx`, `routes/profile/protected/complete.ts`)
  subscribes only when `newsletterOptIn === true`; unchecking stores nothing.
- `subscribe()` requires a verified email and **re-activates an `unsubscribed` row**.
- `NewsletterSourceEnum`: `web_footer`, `account_preferences`, `migration` (DB enum).
- `SYSTEM_USER_ID` exists (`packages/db/src/constants/index.ts:27`);
  `createSystemActor` (`packages/service-core/src/utils/system-actor.ts:50`).

## 7. Part A — opt-in by default (ships first, independent)

### 7.1 Default subscription

- New `NewsletterSubscriberService.ensureDefaultSubscription({ userId, email,
  locale, consent })`:
  - creates an `ACTIVE` email row only when **no row exists** for the user/email;
  - never touches `UNSUBSCRIBED`, `BOUNCED` or `COMPLAINED` rows;
  - `source = 'signup_default'` (new enum value + migration), consent version
    `hos-2940-signup-v1`, IP, UA, timestamps;
  - no welcome email.
- Runs at user creation when the provider delivers a verified email (Google), and
  on the email-verification event for email/password accounts. Unverified accounts
  get no `ACTIVE` row.

### 7.2 Signup checkbox

- Visible, pre-checked «Quiero recibir novedades por email» in the signup form
  (`auth-ui` and/or `apps/web`, wherever the form lives), linking to the privacy page,
  copy in es/en/pt via `@repo/i18n`. Payload field `newsletterOptIn` (default `true`).
- The choice must survive until verification (e.g. stored on the user or in a
  pending row) so 7.1 knows it at verification time.

### 7.3 Recording a refusal

- Unchecking in the signup form or in profile completion writes a row with
  `status = UNSUBSCRIBED`, `unsubscribedAt = now`, consent fields, so no default or
  bulk path can subscribe that account later.

### 7.4 Bulk subscription tooling

- Idempotent operation over accounts with a **verified email and no subscriber
  row**: `ACTIVE`, `source = 'migration'`, consent version `hos-2940-bulk-v1`, and a
  marker that it was bulk-subscribed (for the first-edition notice in Part B).
  Never touches an existing row. No welcome email.
- Dry-run mode that reports counts. Ships in Part A; it is **run** only in step 6
  (after Part B is deployed, so the first edition carries the notice). Running it in
  prod needs the owner's explicit OK in that conversation.
- It touches real user data, not seed data: a `hops`/script command, not a seed
  data-migration.

## 8. Part B — engine extensions and the What's New template

All three extensions are generic: any template can use them.

### 8.1 Audience segmentation by role

- A template version may declare `segmentBy: 'roles'`. When set, the run computes,
  per eligible recipient, the item set each block yields for that recipient's
  audience, groups recipients with an identical item set, and creates **one
  campaign per (locale, segment)**. F2's unique `(run_id, locale_filter)` becomes
  `(run_id, locale_filter, segment_key)` (`segment_key` = stable hash of the
  sorted item ids; empty string when unsegmented).
- A recipient whose set is empty gets nothing that run. The run is
  `skipped_empty` only if every segment is empty.
- Guests (no `user_id`) are treated as holding `USER` only.
- The send path gets an explicit recipient subset per campaign, still filtered by
  `getEligibleForCampaign`.

### 8.2 What's New dynamic source

- New dynamic entity type `WHATS_NEW` with source `PUBLISHED_SINCE_LAST_EDITION`
  (F1 enums + `DYNAMIC_SOURCES_BY_ENTITY_TYPE` + registries), implemented over the
  static catalog through the `DynamicSourcePort` (`fetchCandidates`, `revalidate`,
  `loadCards`).
- **Watermark**: candidates are entries with a real `publishedAt` in
  `(watermark, slotAt]`, where the watermark is the `slotAt` of the template's last
  run that reached `sent` (or the template's activation time when none). A skipped
  or failed run does not move it. `'on-promotion'` entries never qualify.
  **Initial window (HOS-2979, owner decision 2026-12-11):** the lower bound of the
  window is the activation time minus 7 days
  (`WHATS_NEW_ACTIVATION_LOOKBACK_DAYS`, `apps/api/src/services/newsletter/whats-new-source.ts`),
  so the first edition also mails entries published in the week before activation.
  Fetching and revalidation share it. Acknowledgement dedup
  (`findAcknowledgedWhatsNewIds`) keeps later editions from resending them.
- **Audience rule**: an entry is visible to a recipient if
  `filterEntriesByRole({ roles: recipientRoles ∪ {USER} })` keeps it, i.e. tourist
  entries reach everyone and owner-only entries reach only their roles.
- Card: title, Markdown body rendered for email, optional image, localized with
  `resolveEntryLocale` (`es` fallback per field). `minItems = 1`,
  `ifBelowMin = 'skip_run'`.

### 8.3 Count-based frequency cap

- Replace the window-only soft cap with **at most N newsletter deliveries per
  subscriber per 7 rolling days**, N = `HOSPEDA_NEWSLETTER_WEEKLY_CAP` (default 2).
  Implemented in `getEligibleForCampaign`; applies to manual campaigns and templates.
- Per-template `soft_cap_policy` (F2) keeps working: `respect` counts toward and is
  limited by the cap; `ignore` is neither limited nor counted.
- The What's New template uses `ignore` (OQ-6): exempt and not counted.
- Coordinate with F2's own soft-cap changes (pending deliveries of the last 24h
  count) so both land as one rule.

### 8.4 The What's New template

- Created by a seed/data step owned by `SYSTEM_USER_ID` (system user must exist in
  every environment; F2's `created_by` FK is NOT NULL).
- Weekly, Thursday 10:00 ART, `send_mode = auto`, `content_type = productNews`,
  locales `es, en, pt`, `segmentBy: 'roles'`, one `WHATS_NEW` block,
  `soft_cap_policy = ignore`. State `paused` until the owner activates it after the
  staging smoke.
- First-edition notice: a recipient marked bulk-subscribed (7.4) who never received
  an edition of this template gets the «te sumamos» block at the top with the
  one-click unsubscribe link.

## 9. Acceptance criteria

Part A

- AC-A1: Signup with the box checked → `ACTIVE` row, `source = signup_default`, new
  consent version, once the email is verified (immediately for Google).
- AC-A2: Signup with the box unchecked, or unchecking in profile completion → an
  `UNSUBSCRIBED` row; never subscribed later by default or bulk paths.
- AC-A3: No path in this spec re-activates `UNSUBSCRIBED`, `BOUNCED` or `COMPLAINED`.
- AC-A4: Bulk dry-run reports counts and writes nothing; the real run creates rows
  only for verified emails without a row, and is idempotent.
- AC-A5: No welcome email from the default or bulk paths.

Part B

- AC-B1: A What's New run with no entry published since the last sent run is
  `skipped_empty` and the watermark does not move.
- AC-B2: With new entries, each eligible recipient gets exactly one email with only
  the entries for their roles plus every `USER` entry, in their locale.
- AC-B3: `'on-promotion'` entries are never included.
- AC-B4: A failed or skipped run does not lose entries; the next sent run includes
  them and nobody gets a duplicate.
- AC-B5: A non-segmented template behaves exactly as F2 specifies (one campaign per
  locale).
- AC-B6: With `HOSPEDA_NEWSLETTER_WEEKLY_CAP=2`, a `respect` campaign skips a
  subscriber who already received 2 counted newsletter deliveries in the last 7
  days; an `ignore` template is neither blocked nor counted.
- AC-B7: The first edition received by a bulk-subscribed account starts with the
  notice; later editions do not.
- AC-B8: Per-template unsubscribe (F4) and the global one-click unsubscribe both
  work on the What's New template.

## 10. Risks

- R-1: **Bulk subscription reaches people who had said no** before refusals were
  stored (OQ-5b). Accepted; mitigated by the notice and one-click unsubscribe.
  Watch Brevo's complaint rate on the first edition.
- R-2: **Legal.** Default and bulk opt-in must match the privacy page (HOS-2681).
  Not legal advice.
- R-3: **`subscribe()` re-activates unsubscribed rows**; Part A uses its own method.
- R-4: **Segment fan-out.** Bounded by distinct item sets, not role combinations.
- R-5: **F2 delta.** Segmentation changes F2's campaign uniqueness; if F2 lands
  first, Part B ships a migration that widens the unique index.
- R-6: **Cap semantics change for manual campaigns.** Moving from "none in 7 days"
  to "2 in 7 days" lets more manual campaigns through.

## 11. Decision record

All decided with the owner on 2026-12-08, one at a time (OQ-7 resolved from code).

- ~~**OQ-1 — Window.**~~ **Decided 2026-12-08 (owner): since the last digest sent
  (watermark).** A skipped or failed week does not lose entries. Implemented in the engine's run
  history (8.2), see OQ-11.
- ~~**OQ-2 — Audience.**~~ **Decided 2026-12-08 (owner): each recipient gets only
  the entries their roles would see in the app**; guests (no `user_id`) get only
  entries without `roles` or with `USER`. A recipient with an empty set gets
  nothing that week.
  **Amended 2026-12-08 (owner): tourist entries go to everyone.** Entries whose
  `roles` include `USER` are delivered to every recipient regardless of their other
  roles (owners, partners, staff are tourists too). Owner-only entries (e.g.
  `roles: ['HOST']`) still go only to those roles. Note: this deliberately differs
  from the app, where `filterEntriesByRole` hides a `USER`-only entry from an
  account that does not hold `USER`; the digest uses
  `filterEntriesByRole(roles ∪ {USER})`. Whether the app modal should follow is
  out of scope.
- ~~**OQ-3 — Language.**~~ **Decided 2026-12-08 (owner): subscriber `locale`, `es`
  fallback per field** (same as the app).
- ~~**OQ-4 — Default opt-in form and timing.**~~ **Decided 2026-12-08 (owner):
  visible, pre-checked checkbox on the signup form, linking to the privacy page;
  the `ACTIVE` row is created once the email is verified** (at creation for
  providers that deliver a verified email). Unchecked → refusal recorded (OQ-5b). Checkbox copy in
  es/en/pt; owner may have it reviewed legally.
- ~~**OQ-5 — Existing accounts without a row.**~~ **Decided 2026-12-08 (owner):
  subscribe them in bulk** (overrides the issue default and NG-1). Hard limits that
  still apply: only verified emails, never a row in `UNSUBSCRIBED`, `BOUNCED` or
  `COMPLAINED`, consent recorded with `source = 'migration'` and its own consent
  version. Pending: OQ-5b.
- **OQ-5b — Accounts that unchecked the box in profile completion.** Verified on
  `origin/staging`: `routes/profile/protected/complete.ts` only acts when
  `newsletterOptIn === true`; unchecking stores nothing, so those accounts are
  indistinguishable from accounts that skipped the step.
  **Decided 2026-12-08 (owner): (1) + (3).**
  - (1) They are included in the bulk subscription. The **first digest each
    bulk-subscribed account receives** carries a clear notice at the top («Te
    sumamos al newsletter de novedades de Hospeda. Si no lo querés, date de baja
    con un clic acá.») with the one-click unsubscribe link.
  - (3) From now on a refusal is stored: unchecking the box in profile completion
    **or** in the signup form writes a row with `status = UNSUBSCRIBED`,
    `unsubscribedAt = now` and the consent fields. The existing G-5 guard then
    protects it from any later default or bulk subscription. AC-8 changes
    accordingly.
- ~~**OQ-6 — Soft cap.**~~ **Decided 2026-12-08 (owner): the digest is exempt from
  the soft cap and its deliveries do not count toward it.** Its weekly cadence is
  its own cap; `productNews` is its opt-out. On the engine: template
  `soft_cap_policy = ignore` (8.3).
- ~~**OQ-7 — `createdBy`.**~~ **Resolved from code, no owner decision needed:**
  `SYSTEM_USER_ID` already exists (`packages/db/src/constants/index.ts:27`) and is
  the convention for system-initiated rows; the run sends as
  `createSystemActor({ jobId, permissions })` (`packages/service-core/src/utils/system-actor.ts:50`,
  enforced by `scripts/check-system-actor-factory.ts`) with only the newsletter
  permissions it needs. Implementation must confirm the system user row is seeded
  in every environment (the FK is NOT NULL).
- ~~**OQ-8 — Welcome email on default opt-in.**~~ **Decided 2026-12-08 (owner): no
  welcome email** for the signup default nor for the bulk subscription. Manual
  subscriptions (Mi cuenta, web footer) keep theirs.
- ~~**OQ-9 — Day and time.**~~ **Decided 2026-12-08 (owner): Thursday 10:00 ART**,
  stored on the template (8.4). The manifest's `schedule` has no
  explicit time zone (e.g. `ai-questions-weekly-digest` is `0 9 * * 1`);
  implementation must confirm which zone the cron adapter uses and convert (10:00
  ART = 13:00 UTC).

- ~~**OQ-10 — Frequency cap.**~~ **Decided 2026-12-08 (owner): at most 2 newsletter
  emails per subscriber per week** (was effectively 1), for every newsletter. See 8.3.
  OQ-6 still holds: the What's New template is exempt and not counted.
- ~~**OQ-11 — Engine scope and order.**~~ **Decided 2026-12-08 (owner): the system
  must work end to end for any newsletter.** The digest is a template on the
  HOS-2635 engine, not its own job. Order in section 3: Part A → F2 → F3 minimal
  controls → F4 → Part B → bulk run. This supersedes the earlier design of a
  dedicated `newsletter-whats-new-digest` cron and `newsletter_digest_runs` table
  (OQ-1's watermark now lives in the engine's run history, 8.2).

## 12. Implementation notes

- Reuse `filterEntriesByPublishedAt`, `filterEntriesByRole`, `resolveEntryLocale`.
- Everything time-based is testable with `@repo/test-clock`.
- Cron time zone: the manifest's `schedule` has no explicit zone; confirm what the
  adapter uses before encoding Thursday 10:00 ART.
- Env vars added: `HOSPEDA_NEWSLETTER_WEEKLY_CAP` (Part B). Follow the env-var
  workflow in the root `CLAUDE.md` and record them on the Linear issue.
- Smoke `status-needs-smoke-staging`: signup with verification (both providers),
  refusal recording, bulk dry-run, a real What's New edition through Brevo,
  segmentation by role, per-template and one-click unsubscribe.
- Related: HOS-2635/2636/2637/2638/2639 (recurring engine), HOS-2642 (other block
  types), HOS-2681 (legal pages), HOS-2691 (Brevo unsubscribe), HOS-2601 and HOS-2567
  (preferences).

## 13. Linear

Canonical tracking: HOS-2940. Blocked by HOS-2637 and HOS-2639 (Part B only).
