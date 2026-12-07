---
title: Visible AI quota balance, calendar month in Argentina time, and owner quota alerts
linear: HOS-2674
statusSource: linear
type: feature
areas:
  - api
  - web
  - notifications
  - ai-core
created: 2026-11-28
---

# Visible AI quota balance, calendar month in Argentina time, and owner quota alerts

> Draft. Every `file:line` reference below was verified against `origin/staging`
> on 2026-11-28. Re-verify before implementation starts, since staging moves.

## Part 1: Functional Specification

### 1. Overview & Goals

Today a tourist learns how much AI they have left only when the chat refuses them.
The listing owner learns nothing at all: when their own quota runs out, the tourist
gets a generic error and the owner is never told. And "month" means a UTC calendar
month, which in Argentina starts at 21:00 on the last day of the previous month.

This spec makes the AI quota visible and predictable:

- **Goal**:
  - A tourist sees their remaining AI chat and AI search balance for the current
    month before they run out, and knows exactly when it renews.
  - The owner is told by email at 80% and 100% of each per-vertical chat quota and
    sees their usage in their dashboard.
  - A tourist who hits an owner's exhausted quota gets a clear message and a path
    to contact the owner.
  - "Month" means the calendar month in Argentina time for every AI quota.
- **Motivation**: an invisible quota feels like a bug. A refusal without
  explanation loses the tourist, and an owner who never hears about their limit
  cannot upgrade.
- **Success metrics**:
  - Fewer `LIMIT_REACHED` refusals that are a tourist's first contact with the
    quota. Measure `ai_chat_*` PostHog events against `quota_exceeded` rows.
  - Upgrade clicks from the counter and from the 80%/100% emails. Add a UTM or
    `ref` param on the CTA links.
  - Zero support reports about the quota "resetting on the wrong day".
- **Target users**: signed-in tourists (any plan), listing owners of
  accommodation, venue and experience.

### 2. Owner decisions (binding)

These were decided by the owner before this spec was written. They are inputs, not
proposals.

- **D-1. One tourist chat balance.** The tourist chat count is ONE monthly balance
  across `chat`, `chat_venue` and `chat_experience`. It is counted with
  `feature IN (...)` against `max_ai_chat_consumer_per_month`. The owner gate stays
  per vertical and per feature. There is no migration.
- **D-2. Calendar month in Argentina time.** The month is the calendar month in
  `America/Argentina/Buenos_Aires` (fixed UTC-3, no DST). It resets on the 1st at
  00:00 local time. The single month-range used by quota counting changes, so ALL
  AI quotas follow it: tourist and owner, chat, search, and every other feature
  counted through `getMonthlyCallCount`.
  - Every user-facing copy that mentions an AI monthly quota or its renewal must
    say it is a CALENDAR month and show the renewal date. No copy may imply that
    the month counts from purchase or from first use.
- **D-3. Chat and AI search both get a counter.** A new protected endpoint returns
  `used`, `limit` and `resetsAt` for the current actor and month. It covers tourist
  chat (unified) and AI search.
  - The UI shows «Te quedan N de M este mes» in the listing chat and in the AI
    search box.
  - From 80% the counter is highlighted. Free users also see an upsell to the paid
    tourist plan, with the plan name read from the catalog and never hardcoded.
  - At the limit, the UI explains why it stopped and the date it resets.
  - Unlimited means no counter.
  - The counter lives in islands, because pages stay session-blind.
- **D-4. The owner side.**
  - **D-4a.** When the OWNER's quota blocks the chat, the tourist sees a clear,
    translated message: «Esta ficha alcanzó su límite de consultas de IA de este
    mes. Podés escribirle directamente desde Consultar.» It comes with a CTA to the
    Consultar flow. This replaces the literal Spanish `limitMessage`. The refused
    attempt does not consume the tourist's balance.
  - **D-4b.** The owner gets an email at 80% and at 100% of each per-vertical chat
    quota, at most once per threshold, per vertical, per month. It is TRANSACTIONAL
    and links to upgrade.
  - **D-4c.** The owner panel shows «Usaste N de M consultas de IA este mes» per
    vertical, with the reset date.

### 3. User Stories & Acceptance Criteria

Conventions used by every AC:

- **"The period"** is `[startsAt, resetsAt)`, built by `getLocalMonthWindow`
  (`packages/utils/src/local-day.ts:400`) for the instant `now` in
  `MARKET_TIMEZONE`.
- **"Counted rows"** are `ai_usage` rows with `status IN ('success','fallback')`
  whose `created_at` falls in the period.
- **"Unlimited"** means the effective limit is `>= UNLIMITED_LIMIT_VALUE`
  (`isUnlimitedLimit`, `packages/schemas/src/catalog/unlimited-limit.ts`).

#### US-1: The month is the Argentina calendar month (D-2)

**As a** user of any metered AI feature, **I want** my monthly quota to renew at
midnight on the 1st in Argentina, **so that** the renewal matches the calendar I
live by.

- **AC-1.1** **Given** a counted row created at `2026-11-30T23:30:00-03:00`
  (`2026-12-01T02:30Z`), **When** the quota is evaluated at
  `2026-11-30T23:45:00-03:00`, **Then** the row counts for November.
- **AC-1.2** **Given** the same row, **When** the quota is evaluated at
  `2026-12-01T00:30:00-03:00`, **Then** the row does NOT count. December starts
  at 0.
- **AC-1.3** **Given** a row at `2026-12-01T00:30:00-03:00`, **When** evaluated at
  `2026-12-15T12:00:00-03:00`, **Then** it counts for December.
- **AC-1.4** **Given** `now = 2026-12-31T22:00:00-03:00` (`2027-01-01T01:00Z`),
  **When** the period is computed, **Then** `startsAt = 2026-12-01T03:00:00.000Z`
  and `resetsAt = 2027-01-01T03:00:00.000Z` (year rollover).
- **AC-1.5** **Given** any quota-gated AI route (chat, search, text_improve,
  translate, faq_draft, accommodation_import, and `evaluateAiQuota` callers),
  **When** it counts usage, **Then** it uses the same period as AC-1.1 to AC-1.4.
  This holds because they all go through `getMonthlyCallCount`.
- **AC-1.6** **Given** the server runs with `TZ=UTC` or
  `TZ=America/Argentina/Buenos_Aires`, **When** AC-1.1 to AC-1.4 run, **Then**
  the results are identical. The period must not depend on the process time zone.

#### US-2: One tourist chat balance across verticals (D-1)

**As a** tourist, **I want** one AI chat allowance that I can use on any listing,
**so that** the number I see is the number I have.

- **AC-2.1** **Given** a tourist with `max_ai_chat_consumer_per_month = 10`, 4
  counted `chat` rows, 3 `chat_venue` rows and 2 `chat_experience` rows as
  consumer this period, **When** they ask on any listing, **Then** the request is
  allowed (9 < 10). The next one after that succeeds is refused with
  `403 LIMIT_REACHED`, `details.limitKey = 'max_ai_chat_consumer_per_month'`,
  `details.currentCount = 10` and `details.maxAllowed = 10`.
- **AC-2.2** **Given** rows where the tourist is `consumer_user_id`, **When**
  counting, **Then** rows where the tourist is only `user_id` (billed to them as an
  owner) are NOT counted. Legacy rows with `consumer_user_id IS NULL AND user_id =
  tourist` ARE counted, which preserves `countAiUsageForUserFeatureMonth`'s
  HOS-2095 rule.
- **AC-2.3** **Given** the owner gate, **When** a chat on a venue is evaluated,
  **Then** only `chat_venue` rows with `user_id = owner` count against
  `max_ai_chat_venue_per_month`. The owner gate is unchanged per vertical.
- **AC-2.4 (transition)** **Given** a tourist who, before the release, used 10
  `chat` and 10 `chat_venue` this period with limit 10, **When** they open the
  chat, **Then**:
  - they are refused;
  - the counter shows «Te quedan 0 de 10 este mes»;
  - `remaining` is clamped to 0, never negative;
  - the UI does not crash on `used > limit`.

#### US-3: Tourist sees their AI chat balance (D-3)

**As a** signed-in tourist, **I want** to see how many AI questions I have left
this month, **so that** I am not surprised by a refusal.

- **AC-3.1** **Given** a signed-in tourist with limit 10 and 3 used, **When** they
  open the chat panel on any listing, **Then** the panel shows «Te quedan 7 de 10
  este mes», plus a secondary line «Se renueva el 1 de diciembre (mes
  calendario)».
- **AC-3.2** **Given** a tourist at 8 of 10 (≥ 80%), **When** the panel opens,
  **Then** the counter uses the "near limit" style. If a tourist catalog plan has
  a higher, non-zero `max_ai_chat_consumer_per_month` than the tourist's current
  limit, an upsell line names that plan (catalog `name`) and links to
  `planes/turistas/precios/`.
- **AC-3.3** **Given** a tourist with an unlimited limit, **When** the panel opens,
  **Then** no counter and no upsell are shown.
- **AC-3.4** **Given** a tourist whose limit is 0, **When** the panel opens,
  **Then** the counter is not shown. The at-limit message from AC-3.5 is shown
  with the upsell (if a plan offers more), and the composer is disabled.
- **AC-3.5** **Given** a tourist at the limit, **When** they send a question,
  **Then** the API refuses pre-stream (`403 LIMIT_REACHED`) and the panel shows
  «Usaste tus N consultas de IA de este mes. Se renuevan el 1 de diciembre.»,
  plus the upsell when applicable.
- **AC-3.6** **Given** a completed answer, **When** the stream ends with `done`,
  **Then** the counter reflects the new balance. The island refetches the usage
  endpoint.
- **AC-3.7** **Given** the usage endpoint fails (network or 5xx), **When** the
  panel opens, **Then**:
  - no counter is shown;
  - the chat stays fully usable;
  - nothing is printed as a raw key or error.
- **AC-3.8** **Given** a guest (no session), **When** the panel opens, **Then**:
  - the usage endpoint is NOT called;
  - `AiChatGuestUpsell` shows the floor plan's allowance read from the catalog
    (as today);
  - the copy says it is a calendar month that renews on the 1st (see the i18n
    list).
- **AC-3.9** **Given** the reset date, **When** it is rendered in any browser time
  zone, **Then** it is formatted with `timeZone: 'America/Argentina/Buenos_Aires'`.
  A viewer in UTC-8 must still see "1 de diciembre", not "30 de noviembre".

#### US-4: Tourist sees their AI search balance (D-3)

**As a** signed-in tourist, **I want** to see how many AI searches I have left,
**so that** I can decide when to use them.

- **AC-4.1** **Given** a signed-in tourist with `max_ai_search_per_month = 20` and
  5 counted `search` rows (`user_id = tourist`), **When** the AI search panel
  (`SearchChatPanel.client.tsx`) mounts, **Then** it shows «Te quedan 15 de 20
  búsquedas con IA este mes» and the renewal date.
- **AC-4.2** The near-limit (≥ 80%), unlimited, limit-0 and endpoint-failure
  states behave as in AC-3.2, AC-3.3, AC-3.4 and AC-3.7.
- **AC-4.3** **Given** a tourist at the search limit, **When** they submit,
  **Then** the panel shows the translated at-limit message with the reset date.
  It must NOT show the raw API message. Today a `403 LIMIT_REACHED` falls through
  to `return chat.error` (`SearchChatPanel.client.tsx:259`), which shows the
  English "Limit reached". The existing `aiSearch.quotaExhausted` key is unused.
- **AC-4.4** **Given** a completed search turn, **When** the stream ends, **Then**
  the counter refreshes.

#### US-5: Tourist hits the OWNER's quota (D-4a)

**As a** tourist, **I want** to know that it is the listing, not me, that ran out,
**so that** I can still reach the owner.

- **AC-5.1** **Given** an owner who used all of `max_ai_chat_per_month`, **When** a
  tourist asks on that accommodation, **Then**:
  - the API answers `403 LIMIT_REACHED` pre-stream with
    `message = 'accommodations.aiChat.ownerLimitReached'` and
    `details.limitKey = 'max_ai_chat_per_month'`;
  - the panel shows «Esta ficha alcanzó su límite de consultas de IA de este mes.
    Podés escribirle directamente desde Consultar.»
- **AC-5.2** **Given** the listing has the contact flow (`canConsult = true`),
  **When** the owner-limit message shows, **Then** a «Consultar» button calls
  `openListingContactPanel` (`apps/web/src/lib/listing-contact/listing-contact-events.ts`).
  When `canConsult` is false, no button is shown and the message ends after its
  first sentence.
- **AC-5.3** **Given** that refusal, **When** the tourist's balance is read again,
  **Then** it is unchanged.
  - Today's code already guarantees this: the owner gate runs first
    (`chat.ts:201`) and throws before the tourist gate, and the `quota_exceeded`
    row it writes is excluded by status.
  - It must be covered by a test, so a future reorder of the gates cannot break it
    silently.
- **AC-5.4** The same rule applies to venue (`max_ai_chat_venue_per_month`) and
  experience (`max_ai_chat_experience_per_month`). They use the same shared key
  with vertical-neutral wording ("ficha").
- **AC-5.5** **Given** a client that does not know the new key, **When** it
  receives it, **Then** `resolveChatError` maps `LIMIT_REACHED` to a readable
  fallback, never a raw key. This is the existing `errorFallback` behaviour.

#### US-6: Owner is emailed at 80% and 100% (D-4b)

**As a** listing owner, **I want** an email when my AI chat quota is nearly used
up and when it runs out, **so that** I can upgrade before tourists are turned away.

- **AC-6.1** **Given** an owner with accommodation limit 50, **When** a counted
  `chat` row brings their period count to 40 (`ceil(0.8 × 50)`), **Then** exactly
  one outbox row is enqueued:
  - template `ai_chat_quota_threshold`;
  - payload `{ vertical: 'accommodation', threshold: 80, used: 40, limit: 50,
    resetsAt, monthLabel }`;
  - dedup key built as in §7.5: recipient `ownerId`, template, occurrence from
    `subjectKind: 'aiquota'`, `subjectId: <vertical>`, milestone `<threshold>-<limit>`,
    `targetDate: <monthLabel YYYY-MM-DD>`. The limit value is part of the key (owner
    decision OQ-3, 2026-11-28).
- **AC-6.2** **Given** the 80% row already exists for that owner, vertical and
  month, **When** more counted rows arrive below 100%, **Then** no new outbox row is
  created. The unique `email_outbox_dedup_key_uidx` absorbs concurrent finalizers.
- **AC-6.3** **Given** the count reaches 50 (100%), **When** finalize runs, **Then**
  a `threshold: 100` row is enqueued once. If the count jumps from below 40
  straight to ≥ 50, only the 100% row is enqueued.
- **AC-6.4** **Given** a new month, **When** the count reaches 80% again, **Then** a
  new 80% row is enqueued, because the occurrence carries `YYYY-MM` of the
  Argentina month.
- **AC-6.4b** **Given** the owner already got the 80% email at limit 200 this month
  and upgrades to limit 500, **When** the count reaches 400 (80% of 500), **Then** a
  new 80% row is enqueued (the key carries `@500`). Same for 100%. **And Given**
  the limit later returns to 200 in the same month, **Then** no repeat is sent for
  the `@200` thresholds already emailed (their keys exist).
- **AC-6.5** **Given** the owner has 80% thresholds in two verticals, **When** both
  are crossed, **Then** two emails are enqueued, one per vertical.
- **AC-6.6** **Given** an unlimited owner limit, or a limit of 0, **When** finalize
  runs, **Then** no threshold row is ever enqueued.
- **AC-6.7** **Given** a turn whose usage status is `error` (empty answer,
  `chat.usage-status.ts`), **When** finalize runs, **Then** no threshold check runs.
- **AC-6.8** **Given** the threshold check or the enqueue throws, **When** finalize
  runs, **Then** the error is logged and swallowed. The tourist's stream and the
  conversation persistence are unaffected.
- **AC-6.9** **Given** the owner has opted out of reminders, **When** the sender
  processes the row, **Then** it is still sent. The type is TRANSACTIONAL in
  `NOTIFICATION_CATEGORY_MAP`.
- **AC-6.10** The email:
  - states the vertical in human words, `used` of `limit`, that it is a calendar
    month, and the reset date in Argentina time;
  - for 100%, says tourists can still write via Consultar;
  - links to the owner plans page of that vertical, built the same way
    `resolveSubscriptionPlansPathForAudience` resolves it on the web.

#### US-7: Owner sees their usage in the dashboard (D-4c)

**As a** listing owner, **I want** to see my AI chat usage in my dashboard, **so
that** I do not depend on the email.

- **AC-7.1** **Given** an owner entitled to `ai_chat` in accommodation with limit 50
  and 12 used, **When** they open `/[lang]/mi-cuenta/host-dashboard/`, **Then** a
  card in the `HostDashboard` island shows «Usaste 12 de 50 consultas de IA este
  mes» and «Se renueva el 1 de diciembre».
- **AC-7.2** **Given** a venue or experience owner, **When** they open
  `tablero-locales` or `tablero-experiencias` (both render
  `OwnerListingDashboard.client.tsx` through `OwnerDashboardPage.astro`), **Then**
  the same card shows for that vertical.
- **AC-7.3** **Given** ≥ 80%, **Then** the card uses the near-limit style and links
  to the vertical's plans page. **Given** 100%, **Then** the card says tourists are
  sent to Consultar.
- **AC-7.4** **Given** an unlimited owner limit, **Then** the card shows «Consultas
  de IA ilimitadas este mes», with no fraction.
- **AC-7.5** **Given** an owner not entitled to `ai_chat` in that vertical, **Then**
  no card is shown. The vertical is absent from the response.
- **AC-7.6** **Given** the endpoint fails, **Then** the card is not rendered and the
  rest of the dashboard is unaffected.

#### US-8: Calendar-month copy everywhere (D-2)

**As a** user, **I want** every AI quota text to say it is a calendar month,
**so that** I never think it counts from my purchase.

- **AC-8.1** Every key in §9.2 "changed keys" says calendar month and/or names the
  renewal moment: «el 1 de cada mes» in static contexts, or a concrete date in
  islands. This holds in es, en and pt.
- **AC-8.2** Static, cacheable pages (plan pages, comparison tables, presentation
  pages) never render a concrete computed date. They say «se renueva el día 1 de
  cada mes (hora de Argentina)». A cached HTML page with a concrete date would go
  stale across the boundary.
- **AC-8.3** No key in the inventory contains wording that ties renewal to
  purchase, subscription start or first use.

### 4. UX Considerations

#### 4.1 States of the tourist counter (chat panel and AI search panel)

| State | Condition | Rendering |
|---|---|---|
| Guest | no session | No fetch. Chat: `AiChatGuestUpsell` with calendar-month copy. Search: existing `LoginCta` (unchanged). |
| Loading | fetch in flight | Nothing. No skeleton and no layout jump: the line appears when ready. |
| Error | fetch failed | Nothing. The chat or search stays usable. A `warn` is logged in DEV only. |
| Unlimited | `balance.kind === 'unlimited'` | No counter, no upsell. |
| Limit 0 | metered, `limit === 0` | No counter. At-limit message + upsell (if a plan offers more) + composer disabled. |
| Normal | `used < ceil(0.8 × limit)` | «Te quedan N de M este mes» + «Se renueva el {date} (mes calendario)». |
| Near limit | `ceil(0.8 × limit) ≤ used < limit` | Same text with the near-limit style (a token color from design tokens) + upsell line if a higher catalog plan exists. |
| At limit | `used ≥ limit` | «Usaste tus M consultas de IA de este mes. Se renuevan el {date}.» + upsell if applicable + composer disabled. |
| Owner exhausted | refusal with `ownerLimitReached` | Owner-limit message + «Consultar» CTA (when `canConsult`). The tourist counter is unchanged. |

- **Do not confuse two caps.** The per-conversation cap (`status === 'at_cap'`,
  `atCapMessage`, `AI_CHAT_MAX_MESSAGES`) is a different cap and keeps its current
  UI. The monthly at-limit message must not reuse `atCapMessage`.
- **Accessibility.**
  - The counter is a `<p>` inside the panel, not a live region.
  - After a completed turn the new value is NOT announced, because announcing it
    every turn would be noise.
  - The at-limit message IS placed in the existing error bubble, which is already
    announced.
  - Color is never the only signal for near limit: the text stays explicit.
- **Styling.** CSS Modules only (`AiChatWidget.module.css`,
  `SearchChatPanel.module.css`) with design tokens. No Tailwind on web.

#### 4.2 Owner dashboard card

- **Owner dashboard card**:
  - One stat card per entitled vertical, in the island of that vertical's
    dashboard.
  - Follow `HostPlanStatCard.client.tsx` and `plan-stat.ts`
    (`apps/web/src/components/account/dashboard/`) for structure and style.
  - States: loading (the card's existing skeleton pattern, if `HostPlanStatCard`
    has one, otherwise nothing), error (no card), unlimited, normal, near, at
    limit.

#### 4.3 Upsell plan resolution (never hardcoded)

- **Upsell plan resolution**:
  1. Read the tourist catalog with `fetchPublicPlans({ vertical: 'tourist' })`,
     as `use-listing-chat-plan.ts` already does.
  2. Pick the cheapest plan whose `limits.max_ai_chat_consumer_per_month` (or
     `max_ai_search_per_month` for search) is greater than the tourist's current
     limit, treating unlimited as greater.
  3. If there is none, show no upsell.
  4. Use that plan's catalog `name`.
  - This covers Free tourists, as the owner asked. It also naturally shows nothing
    to a VIP tourist with no higher plan.

### 5. Out of Scope

- AI search balance for guests. Guests cannot use AI search; `LoginCta` stays.
- Rolling windows or billing-cycle anniversaries. The owner decided calendar
  month (D-2).
- Historic usage charts or per-day breakdowns.
- Admin UI changes, including the admin AI usage dashboards and admin copy
  (`admin-common.json` `LIMIT_REACHED`). Their PERIOD does change (D-2b below);
  only their UI and copy are out of scope.
- Emails to tourists about their own quota.
- Making the count and the insert atomic (pre-existing race, see R-1).
- Translating emails to en/pt. Owner-facing outbox mails are Spanish today, as in
  `vertical-listing-renderers.tsx`. A localized mail follows if the owner asks.
- The `whats-new.ts` historical entries.

## Part 2: Technical Analysis

### 6. Current baseline (verified on origin/staging)

- **Recording.** `finalizeChatTurn` (`apps/api/src/routes/ai/protected/chat.finalize.ts:99-112`)
  writes ONE `ai_usage` row per turn with `userId: ownerId` and
  `consumerUserId: actorId`. The status comes from `resolveChatUsageStatus`
  (`chat.usage-status.ts`); an empty answer is recorded as `error`.
- **Counting.** `getMonthlyCallCount`
  (`packages/ai-core/src/usage/reporting/monthly-call-count.ts:107-123`) counts
  `status IN ('success','fallback')` in the UTC month (`getUtcMonthRange`,
  `month-range.ts:82`). It accepts a SINGLE `feature`.
  `countAiUsageForUserFeatureMonth` (`packages/ai-core/src/storage/usage.queries.ts:412-463`)
  filters one feature through `buildConditions({ feature })`. With
  `keyedBy: 'consumer'` it matches `consumer_user_id = X OR (consumer_user_id IS
  NULL AND user_id = X)`.
- **Indexes** (`ai_usage.dbschema.ts:117-135`):
  `aiUsage_userId_feature_created_idx` and
  `aiUsage_consumerUserId_feature_created_idx`. Both serve `feature IN (...)`.
- **Gates.**
  - `apps/api/src/routes/ai/protected/chat.ts:198-224` runs the owner gate first
    (`ai_chat` entitlement, `OWNER_CHAT_LIMIT_BY_ENTITY_TYPE`, literal Spanish
    `limitMessage` at `:209`).
  - The tourist gate follows (`max_ai_chat_consumer_per_month`, TOURIST vertical,
    `feature: ownerFeature`, `countKeyedBy: 'consumer'`, `limitMessage:
    'accommodations.aiChat.consumerLimitReached'`).
  - `evaluateAiQuota` and `enforceAiQuota` live in
    `apps/api/src/utils/listing-access/ai-quota-gate.ts:33-160`.
  - The refusal is `ServiceError(LIMIT_REACHED, message, { limitKey, currentCount,
    maxAllowed })`, which becomes HTTP 403 pre-stream. `LIMIT_REACHED` details are
    public contract (`apps/api/docs/error-contract.md`, "error.details is
    debug-only, except for two public-contract codes").
- **Search.** `search-chat.ts:547-552` gates `feature: 'search'` with
  `max_ai_search_per_month`, keyed by `user_id`.
- **Other `getMonthlyCallCount` consumers**, which all go through
  `evaluateAiQuota` and `enforceAiQuota` (so they follow D-2 automatically):
  `text-improve.ts:124`, `translate.ts:187`, `listing-question-faq-draft.ts:48`,
  `import-from-url.ts:348`, `services/translation/metered-translation.ts:153` and
  `listing-translation-state.ts:102`.
- **Month helper that already exists.** `getLocalMonthWindow({ instant, timeZone =
  MARKET_TIMEZONE })` in `packages/utils/src/local-day.ts:400` returns the
  half-open `[monthStart, nextMonthStart)` UTC instants of the local calendar
  month. Its JSDoc example shows Buenos Aires producing
  `2026-09-01T03:00:00.000Z`. `MARKET_TIMEZONE` is defined at `local-day.ts:28`.
  `@repo/ai-core` does NOT depend on `@repo/utils` today (`packages/ai-core/package.json`).
- **Limits.**
  - Read from the effective set through `resolveLimitStep`
    (`packages/verticals/src/authorization/limit-step.ts`); an absent limit reads
    as `0`.
  - The unlimited sentinel is `UNLIMITED_LIMIT_VALUE = 2147483647`.
  - `toEffectiveSetView` encodes values as `number | 'Infinity'`.
  - The closest endpoint pattern is
    `apps/api/src/routes/user/protected/effective-set.ts` (`GET
    /api/v1/protected/users/me/effective-set`, `createProtectedRoute`,
    `emailUnverifiedOperation: 'READ_OWN'`).
- **Web chat.**
  - `use-listing-chat-plan.ts` derives an *allowance*, not a balance. It needs
    several requests and its own comment says so.
  - `AiChatIntro.tsx:27-29` renders `accommodations.aiChat.monthlyAllowance_*`.
  - The refusal UI is at `AiChatWidget.tsx:304-327`. The tourist case keys off
    `errorMessage === 'accommodations.aiChat.consumerLimitReached'` and shows the
    «Ver planes» link.
  - The owner refusal falls to `errorFallback.LIMIT_REACHED` in `ai-chat-copy.ts`
    («El chat de IA no está disponible para … en este momento.»).
- **Web search.** `SearchChatPanel.client.tsx:248-259` maps 429 and 5xx only. A
  403 shows the raw message.
- **Notifications.**
  - `PLAN_DOWNGRADE_LIMIT_WARNING` (TRANSACTIONAL,
    `config/notification-categories.ts:70`) has a catalog entry, a template and a
    subject, but **no producer anywhere in `apps/` or `packages/service-core`**
    on staging. It is a shape precedent, not a delivery precedent.
  - The live, deduplicated delivery path is the **email outbox**:
    - table `email_outbox` (`packages/db/src/schemas/email-outbox/email_outbox.dbschema.ts`);
    - UNIQUE `dedup_key` = `(recipient, template, occurrence)`, built with
      `buildEmailDedupKey` (`packages/db/src/models/email-outbox/email-outbox-dedup-key.ts`);
    - enqueued with `emailOutboxModel.enqueue`;
    - rendered by a renderer registered in
      `packages/notifications/src/services/outbox/`.
  - The precedent for an outbox template that IS a `NotificationType`, so that
    `createOutboxOptOutReader` applies the category, is
    `trial-campaign-renderers.tsx:83-88`.
  - `ai-cost-alert.service.ts` dedups by a SELECT on `notification_log` before
    sending, which is racy. It is not followed here.
- **Owner dashboards.**
  - `mi-cuenta/host-dashboard.astro` mounts `HostDashboard.client.tsx`, which
    already renders `HostPlanStatCard.client.tsx`.
  - `mi-cuenta/tablero-locales.astro` and `tablero-experiencias.astro` render
    `components/account/dashboard/OwnerDashboardPage.astro`, which mounts
    `OwnerListingDashboard.client.tsx`.

### 7. Architecture

#### 7.1 Single month window for quotas (D-2)

- In `packages/ai-core/src/usage/reporting/month-range.ts`, add
  `getQuotaMonthRange({ now }): { monthStart, monthEnd }`.
  - It delegates to `getLocalMonthWindow({ instant: now })` from `@repo/utils`
    (`timeZone` defaults to `MARKET_TIMEZONE`).
  - It maps `nextMonthStart` to `monthEnd` so the storage input stays unchanged.
  - Add `@repo/utils: workspace:*` to `packages/ai-core/package.json`. This is an
    internal workspace dependency with no cycle: `@repo/utils` depends only on
    `@repo/config` and `@repo/logger`.
- `getMonthlyCallCount` replaces its `getUTCFullYear`/`getUTCMonth` +
  `getUtcMonthRange` block with `getQuotaMonthRange({ now })`.
- **D-2b (owner, 2026-11-28): every monthly AI window uses the same month.** The
  operator cost ceiling (`packages/ai-core/src/usage/ceiling.ts:263`) and admin usage
  reporting (`usage-reporting.ts`) also switch from `getUtcMonthRange` to
  `getQuotaMonthRange`. After this change no AI code path computes a UTC month;
  remove `getUtcMonthRange` if it has no other caller, and add a guard test that
  fails if any AI quota/usage code path (`packages/ai-core/src`, `apps/api/src/routes/ai/`,
  `apps/api/src/utils/listing-access/ai-quota-gate.ts`, the usage endpoint and the
  threshold module) calls `getUtcMonthRange` or derives a month from `getUTCMonth()`.
  Non-AI uses in `apps/api/src` (view rollups, digests, visitor hash, chat date range)
  are legitimate and out of the guard's scope. Accepted cost: the
  ceiling no longer aligns to providers' UTC invoicing (3 h edge).
- Export `getQuotaMonthRange` from `@repo/ai-core`. The usage endpoint and the
  threshold check use it too, so there is ONE definition of "this month".
- Update the module JSDoc in `monthly-call-count.ts` and `month-range.ts`, which
  today state "calendar-month UTC (owner-approved 2026-06-04)". Record the new
  owner decision (HOS-2674 D-2) and that it supersedes the old one for quotas only.
- `scripts/check-local-date-math.sh` must stay green. The helper uses integer
  arithmetic on a localized date, never `setMonth`.

#### 7.2 Multi-feature counting (D-1)

- `CountAiUsageForUserFeatureMonthInput` changes from `feature: string` to
  `features: readonly [string, ...string[]]` (non-empty). The query uses
  `feature IN (...)` with the same `sql.join` pattern the function already uses for
  `statuses` (`usage.queries.ts:445-450`).
  - Keep `buildConditions` for the period and add the feature condition
    separately, or extend `buildConditions` to accept `features`. Choose whichever
    keeps the other callers unchanged.
- `GetMonthlyCallCountInput` gets `features` too. The old `feature` field is
  removed and the callers are migrated. Pick ONE shape; do not keep both. There
  are 2 call sites in ai-core and the gate, plus tests.
- `evaluateAiQuota` and `enforceAiQuota` gain optional
  `countFeatures?: readonly AiFeature[]`, which defaults to `[args.feature]`.
  - `feature` keeps meaning "the feature recorded on the `quota_exceeded` row".
  - `countFeatures` means "the features summed into the count".
- Add a new constant in `apps/api/src/utils/listing-access/ai-quota-catalog.ts`:

  ```ts
  /** Features summed into the tourist's single chat balance (HOS-2674 D-1). */
  export const TOURIST_CHAT_QUOTA_FEATURES = ['chat', 'chat_venue', 'chat_experience'] as const satisfies readonly AiFeature[];
  ```

  - A unit test asserts it equals the set of values of `CHAT_FEATURE_BY_ENTITY_TYPE`
    (`apps/api/src/services/ai-context/`). A future fourth chat vertical then fails
    the test instead of silently getting its own balance.
- `chat.ts` tourist gate: pass `countFeatures: TOURIST_CHAT_QUOTA_FEATURES`. The
  owner gate is unchanged.

#### 7.3 Owner-limit message (D-4a)

- `chat.ts:209`: `limitMessage: 'accommodations.aiChat.ownerLimitReached'`.
  - The key is shared, because `ownerLimitReached` is not in
    `VERTICAL_SPECIFIC_KEYS`.
  - Its wording is vertical-neutral ("ficha").
- Web:
  - `AiChatWidget.tsx` adds a branch for
    `errorCode === 'LIMIT_REACHED' && errorMessage ===
    'accommodations.aiChat.ownerLimitReached'`. It renders the message and, when
    `canConsult`, a button that calls `openListingContactPanel`, which is already
    imported in the widget.
  - Add `ownerLimitReached` and `ownerLimitConsultCta` to `SHARED_FALLBACKS` in
    `ai-chat-copy.ts`.
  - Confirm that `CLIENT_I18N_KEY_PREFIXES` already ships `accommodations.aiChat`
    (guard `test/lib/i18n-client-namespaces.guard.test.ts`).
- Gate order: add a code comment at the owner gate stating that it MUST run before
  the tourist gate (AC-5.3), and add a test.

#### 7.4 Usage endpoint (D-3, D-4c)

- New route `apps/api/src/routes/user/protected/ai-usage.ts`, mounted in
  `routes/user/protected/index.ts` next to `protectedGetMyEffectiveSetRoute`.
  Handler steps:
  1. Read `actor` with `getActorFromContext`. The factory already rejects a guest
     actor with 401.
  2. Compute `{ monthStart, monthEnd } = getQuotaMonthRange({ now: new Date() })`.
  3. **`scope=tourist`.**
     - Read `ports.effectiveSet({ userId, vertical: TOURIST })` once.
     - Chat: `count = getMonthlyCallCount({ userId, features:
       TOURIST_CHAT_QUOTA_FEATURES, keyedBy: 'consumer', now })`, with
       `limit = effective.limits.get({ key: 'max_ai_chat_consumer_per_month', ... }) ?? 0`.
     - Search: `features: ['search']`, `keyedBy: 'user'`, key
       `max_ai_search_per_month`.
  4. **`scope=owner`.** For each of `accommodation`, `venue` and `experience`:
     - read the effective set;
     - when `resolveEntitlementStep` allows `ai_chat`, count
       `CHAT_FEATURE_BY_ENTITY_TYPE[v]` keyed by `user` against
       `OWNER_CHAT_LIMIT_BY_ENTITY_TYPE[v]`;
     - otherwise omit that vertical.
     - Move `OWNER_CHAT_LIMIT_BY_ENTITY_TYPE` out of `chat.ts` into
       `ai-quota-catalog.ts` so both use one map.
  5. Map each `(count, limit)` to an `AiQuotaBalance` (§8) with a pure helper,
     `toAiQuotaBalance({ used, limit })`:
     - unlimited when `isUnlimitedLimit`;
     - otherwise metered, with `remaining = max(0, limit - used)`.
- Extract steps 3-5 into a small service function,
  `readAiQuotaBalances({ userId, scope, now, ports })`, in
  `apps/api/src/services/ai-quota-balance.ts`. This keeps the route thin and
  testable with injected ports (RO-RO).
- Counts and limits use the SAME functions the gates use. This is the "single
  source" property: the counter can never disagree with the gate except through
  the race (R-1).

#### 7.5 Owner threshold emails (D-4b)

**Where the check runs: in `finalizeChatTurn`, right after a successful
`recordAiUsage`, only when `usageStatus` is a counted status.** Recommended for
these reasons:

1. It runs after the row exists. The count it reads includes the call that just
   delivered value. The pre-stream gate only knows the count *before* the call,
   and the call may still fail; failed calls do not count, so a gate-side check
   would email about usage that never happened.
2. It is off the tourist's critical path. Finalize runs after the stream ended
   and already "never throws".
3. It costs one indexed `COUNT` (`aiUsage_userId_feature_created_idx`). The owner
   limit is already resolved in `chat.ts` (`ownerEffectiveSet`), so pass
   `ownerChatLimit: number` into `FinalizeChatTurnInput` and do not re-read the
   effective set.
4. Rejected alternative, a cron sweep: no hot-path cost and naturally batched,
   but the 100% email would arrive hours after tourists start being refused, and
   it adds a 17th billing-adjacent job. Timeliness is the point of the 100% email.

Flow, in a new module
`apps/api/src/services/ai-quota-threshold/ai-quota-threshold-notice.ts`:

```ts
/** Pure: which threshold (if any) `used` has reached for `limit`. */
export function resolveAiQuotaThreshold(input: { readonly used: number; readonly limit: number }): { readonly threshold: 80 | 100 | null };
// limit unlimited or <= 0 -> null; used >= limit -> 100; used >= ceil(0.8 * limit) -> 80; else null

export async function enqueueOwnerAiQuotaThresholdNotice(input: {
    readonly ownerId: string;
    readonly vertical: 'accommodation' | 'venue' | 'experience';
    readonly feature: AiFeature;
    readonly limit: number;
    readonly now: Date;
}, ports?: { count?; recipient?; enqueue? }): Promise<{ readonly status: 'NONE' | 'ENQUEUED' | 'DUPLICATE' | 'NO_RECIPIENT' | 'FAILED' }>;
```

- **Shared ratio.** Put `resolveAiQuotaThreshold` and
  `AI_QUOTA_NEAR_LIMIT_RATIO = 0.8` in `@repo/utils`
  (`packages/utils/src/ai-quota-threshold.ts`). The web near-limit style uses the
  SAME function, so the web and the email agree on what "80%" means.
- **Recipient.** Read the owner's email from `users` at enqueue time (capture at
  enqueue, as the outbox requires). No email means `NO_RECIPIENT` plus a log.
- **Dedup key.** `buildEmailDedupKey({ recipient: ownerId, template:
  NotificationType.AI_CHAT_QUOTA_THRESHOLD, occurrence: buildScheduleOccurrence({
  subjectKind: 'aiquota', subjectId: vertical, milestone: \`${threshold}-${limit}\`,
  targetDate: monthLabel }) })`.
  - `limit` is the owner's effective limit at the moment of the check (OQ-3: a
    mid-month limit change re-arms both thresholds). Verify the milestone's allowed
    characters in `buildScheduleOccurrence` and use a separator it accepts.
  - `monthLabel` is `getLocalMonthWindow(...).monthLabel`, for example
    `'2026-11-01'`. It satisfies the `YYYY-MM-DD` check.
  - `buildScheduleOccurrence` forbids `:` inside `subjectKind`, so use
    `aiquota`, not `ai:quota`.
- **Enqueue.** Call `emailOutboxModel.enqueue(...)` inside a savepoint, following
  `enqueueFixReportedNotice` (`apps/api/src/services/listing-notices/fix-reported-notice.ts`).
  - A duplicate returns `enqueued: false`, which maps to `DUPLICATE`. That is
    expected, not an error.
  - Concurrency is safe because of the UNIQUE index.
- **Payload.** `{ vertical, threshold, used, limit, resetsAt: ISO, monthLabel }`.
  The renderer formats dates with `MARKET_TIMEZONE`.
- **Detached.** Finalize calls it with `void ... .catch(log)`, the same way
  `scheduleChatAnswerClassification` is detached. It is never awaited on the
  `done` path.

Notification plumbing, following the `trial-campaign-renderers.tsx` precedent:

- `NotificationType.AI_CHAT_QUOTA_THRESHOLD = 'ai_chat_quota_threshold'` in
  `packages/notifications/src/types/notification.types.ts`.
- The payload type `AiChatQuotaThresholdPayload`.
- `NOTIFICATION_CATEGORY_MAP[AI_CHAT_QUOTA_THRESHOLD] = TRANSACTIONAL`, with a
  comment explaining why it is not a reminder: it reports that tourists are
  being, or are about to be, turned away from the owner's own listing.
- A subject in `utils/subject-builder.ts`. It has two variants, 80 and 100.
- A React Email template under `templates/` (new folder `ai/` or next to
  `subscription/plan-downgrade-limit-warning.tsx`), using the HOS-2565 user layout.
- An outbox renderer registered by template id.
- A catalog entry with scenarios `80` and `100` for each vertical label, plus a
  layout declaration. The catalog and layout guard tests fail without them.

#### 7.6 Data flow

```mermaid
sequenceDiagram
    participant T as Tourist island (chat/search)
    participant API as API
    participant Q as ai-core (getMonthlyCallCount / getQuotaMonthRange)
    participant DB as ai_usage / email_outbox
    T->>API: GET /protected/users/me/ai-usage?scope=tourist
    API->>Q: counts (chat IN 3 features, consumer) + (search, user)
    Q->>DB: COUNT in [monthStart, monthEnd)
    API-->>T: period + balances
    T->>API: POST /protected/ai/chat (SSE)
    API->>Q: owner gate (feature of vertical) then tourist gate (3 features)
    API-->>T: stream ... done
    API->>DB: recordAiUsage (owner user_id, tourist consumer_user_id)
    API->>Q: owner count (detached)
    API->>DB: enqueue outbox row (UNIQUE dedup_key) if 80/100 reached
    T->>API: GET ai-usage (refresh after done)
```

### 8. Data Model / Contracts

| Table/Schema | Change | Description |
|---|---|---|
| `ai_usage` | none | No migration (D-1). Existing indexes serve `IN`. |
| `email_outbox` | none | New template id only. |
| `@repo/schemas` | new | `packages/schemas/src/entities/ai/ai-usage-balance.schema.ts` (below), exported from the `ai` barrel. |
| `@repo/notifications` | new | `NotificationType.AI_CHAT_QUOTA_THRESHOLD` + payload + category + subject + template + renderer + catalog entry. |
| `@repo/utils` | new | `ai-quota-threshold.ts` (`resolveAiQuotaThreshold`, `AI_QUOTA_NEAR_LIMIT_RATIO`). |
| `@repo/ai-core` | modify | `getQuotaMonthRange`; `features` in the count inputs; new `@repo/utils` dependency. |

**Migrations needed**: no. No env vars.

```ts
// packages/schemas/src/entities/ai/ai-usage-balance.schema.ts
import { z } from 'zod';

/** Monthly balance of one metered AI quota for the current actor (HOS-2674). */
export const AiQuotaBalanceSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('unlimited'),
        used: z.number().int().nonnegative()
    }),
    z.object({
        kind: z.literal('metered'),
        used: z.number().int().nonnegative(),
        limit: z.number().int().nonnegative(),
        /** max(0, limit - used): never negative, even when used > limit (D-1 transition). */
        remaining: z.number().int().nonnegative()
    })
]);

export const AiUsageScopeSchema = z.enum(['tourist', 'owner']);

export const AiUsageQuerySchema = z.object({ scope: AiUsageScopeSchema });

export const AiUsagePeriodSchema = z.object({
    /** First instant of the Argentina calendar month (UTC ISO). */
    startsAt: z.string().datetime(),
    /** First instant of the NEXT Argentina calendar month (UTC ISO): when every AI quota renews. */
    resetsAt: z.string().datetime(),
    timeZone: z.literal('America/Argentina/Buenos_Aires')
});

export const AiOwnerChatUsageSchema = z.object({
    vertical: z.enum(['accommodation', 'venue', 'experience']),
    limitKey: z.enum(['max_ai_chat_per_month', 'max_ai_chat_venue_per_month', 'max_ai_chat_experience_per_month']),
    balance: AiQuotaBalanceSchema
});

export const AiUsageResponseSchema = z.object({
    period: AiUsagePeriodSchema,
    /** Present iff scope = tourist. */
    tourist: z.object({ chat: AiQuotaBalanceSchema, search: AiQuotaBalanceSchema }).optional(),
    /** Present iff scope = owner. Only verticals where the actor holds `ai_chat`. */
    owner: z.array(AiOwnerChatUsageSchema).optional()
});
// + z.infer types: AiQuotaBalance, AiUsageQuery, AiUsageResponse
```

- Reuse the existing `LimitKeyEnum` values for `limitKey` instead of string
  literals, if `LimitKeyEnum` is a z-enum-compatible export. Check during
  implementation.
- The `timeZone` literal must equal `MARKET_TIMEZONE`. A unit test asserts it.

### 9. API Design

#### `GET /api/v1/protected/users/me/ai-usage?scope=tourist|owner`

- **Factory**: `createProtectedRoute` with `requestQuery: AiUsageQuerySchema.shape`,
  `responseSchema: AiUsageResponseSchema` and `emailUnverifiedOperation:
  'READ_OWN'`. It mirrors `effective-set.ts`.
- **Auth**: user session. A guest actor gets 401 (`isGuestActor`, error contract
  R2). No `PermissionEnum`: it reads only the actor's own data.
- **Caching**: private and never edge-cached. Confirm that the protected tier
  already sends `Cache-Control: private, no-store`; add it if not.
- **Response 200**, example for `scope=tourist` at `2026-11-20`:

  ```json
  {
    "success": true,
    "data": {
      "period": { "startsAt": "2026-11-01T03:00:00.000Z", "resetsAt": "2026-12-01T03:00:00.000Z", "timeZone": "America/Argentina/Buenos_Aires" },
      "tourist": {
        "chat":   { "kind": "metered", "used": 3, "limit": 10, "remaining": 7 },
        "search": { "kind": "unlimited", "used": 41 }
      }
    }
  }
  ```

  The envelope follows `ResponseFactory`, like the sibling routes.
- **Errors** (order per `apps/api/docs/error-contract.md`):

  | Case | Status | `error.code` |
  |---|---|---|
  | No session / guest actor | 401 | `UNAUTHORIZED` |
  | Email unverified outside closed list | 403 | `EMAIL_NOT_VERIFIED` (not expected: `READ_OWN`) |
  | `scope` missing or not `tourist`/`owner` | 400 | `VALIDATION_ERROR` |
  | Effective-set or count failure | 500 | `INTERNAL_ERROR` (message not echoed, R1b) |

  There is no 404: the resource is always "me".

#### Changed: `POST /api/v1/protected/ai/chat` (pre-stream refusal)

- Owner-limit refusal: `403 LIMIT_REACHED`, with
  `message: 'accommodations.aiChat.ownerLimitReached'` and details unchanged
  (`limitKey`, `currentCount`, `maxAllowed`).
- Tourist refusal: unchanged code and message. `currentCount` is now the
  unified count.

#### 9.1 Web client

- Add `aiUsageApi.getMine({ scope })` to `apps/web/src/lib/api/endpoints-protected`,
  typed with `AiUsageResponse`.
- New hook `apps/web/src/hooks/use-ai-usage.ts`:
  `useAiUsage({ apiUrl, scope, enabled })` returns
  `{ status: 'idle' | 'loading' | 'ready' | 'error', data?, refresh }`.
  - It is `enabled` only for a signed-in viewer.
  - `refresh` is called after a `done` frame and after a `LIMIT_REACHED`
    refusal.
- `use-listing-chat-plan.ts`:
  - Its allowance-only role is superseded for signed-in users by `useAiUsage`.
  - Keep it only for what it still supplies: the plan chip name and VIP flag.
  - Remove the `quota` field and its four request branches if nothing else
    consumes them. If unsure, ask before deleting (pattern change).
- New presentational component `AiQuotaCounter.tsx`, with a CSS Module. It is
  shared by the chat panel and the search panel and takes `{ balance, resetsAt,
  locale, kind: 'chat' | 'search', upsell? }`. It renders the states of §4.1.
- New `AiChatUsageStatCard.client.tsx` in
  `apps/web/src/components/account/dashboard/`. It is used by `HostDashboard`
  (accommodation) and `OwnerListingDashboard` (venue/experience) and calls
  `useAiUsage({ scope: 'owner' })`.
- A date formatter helper `formatAiQuotaResetDate({ resetsAt, locale })`.
  - It uses `Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long',
    timeZone: MARKET_TIMEZONE })`.
  - It formats `new Date(resetsAt)`. `resetsAt` is local midnight of the 1st,
    which displays as the 1st in Argentina time.
  - Guests compute the same boundary locally with `getLocalMonthWindow` from
    `@repo/utils`, which apps/web already depends on, because they cannot call the
    endpoint. The function is the same, so the result is the same.

### 10. i18n (es / en / pt)

All keys go into `packages/i18n/src/locales/{es,en,pt}/*.json`. es is the source.
en and pt are human translations, not machine-marked, since the What's New gate
rejects `'machine'` marks only for whats-new entries. Proposed es copy:

#### 10.1 New keys

| Key | es |
|---|---|
| `accommodations.aiChat.balance` | «Te quedan {{remaining}} de {{limit}} consultas de IA este mes» |
| `accommodations.aiChat.balanceResets` | «Se renueva el {{date}} (mes calendario, hora de Argentina)» |
| `accommodations.aiChat.balanceAtLimit` | «Usaste tus {{limit}} consultas de IA de este mes. Se renuevan el {{date}}.» |
| `accommodations.aiChat.balanceUpsell` | «Con {{plan}} tenés más consultas por mes.» |
| `accommodations.aiChat.balanceUpsellCta` | «Ver {{plan}}» |
| `accommodations.aiChat.ownerLimitReached` | «Esta ficha alcanzó su límite de consultas de IA de este mes. Podés escribirle directamente desde Consultar.» |
| `accommodations.aiChat.ownerLimitConsultCta` | «Consultar» |
| `aiSearch.balance` | «Te quedan {{remaining}} de {{limit}} búsquedas con IA este mes» |
| `aiSearch.balanceResets` | same pattern as chat |
| `aiSearch.balanceAtLimit` | «Usaste tus {{limit}} búsquedas con IA de este mes. Se renuevan el {{date}}.» |
| `aiSearch.balanceUpsell` / `aiSearch.balanceUpsellCta` | same pattern as chat |
| `account.dashboard.aiChatUsage.title` | «Consultas de IA de tus fichas» |
| `account.dashboard.aiChatUsage.used` | «Usaste {{used}} de {{limit}} consultas de IA este mes» |
| `account.dashboard.aiChatUsage.unlimited` | «Consultas de IA ilimitadas este mes» |
| `account.dashboard.aiChatUsage.resets` | «Se renueva el {{date}} (mes calendario)» |
| `account.dashboard.aiChatUsage.nearLimit` | «Te queda poco. Mejorá tu plan para que los viajeros sigan recibiendo respuestas.» |
| `account.dashboard.aiChatUsage.atLimit` | «Llegaste al límite: los viajeros ven el botón Consultar en lugar del chat hasta el {{date}}.» |
| `account.dashboard.aiChatUsage.cta` | «Ver planes» |

Notes on the new keys:

- Choose singular and plural forms (`_one`/`_other`) where `{{limit}}` or
  `{{remaining}}` can be 1, following `monthlyAllowance_one/_other`.
- The `account.dashboard.*` namespace is a suggestion. Use whichever namespace
  `HostPlanStatCard` reads, and add its prefix to `CLIENT_I18N_KEY_PREFIXES` if it
  is new.

#### 10.2 Changed keys (inventory of AI monthly-quota copy, D-2)

| Key / location | Today (es) | Change |
|---|---|---|
| `accommodations.aiChat.monthlyAllowance_{one,other}` | «{{count}} consultas por mes con tu plan.» | Superseded by `balance` for signed-in users. Remove it if unused after the change, or reword to «… por mes calendario con tu plan.» |
| `accommodations.aiChat.guestMonthlyQuota_{one,other}` | «Creá tu cuenta gratis y consultá hasta {{count}} veces por mes.» | «… hasta {{count}} veces por mes calendario, entre todos los alojamientos, locales y experiencias. Se renueva el día 1 de cada mes.» |
| `accommodations.aiChat.consumerLimitReached` | «Alcanzaste tu límite mensual de chats con IA. Actualizá tu plan…» | Kept as the API message key. Its rendered text is replaced by `balanceAtLimit` with the date. Reword the fallback to name the calendar month. |
| `aiSearch.quotaExhausted` (unused today) | «Alcanzaste el límite mensual de búsquedas con IA.» | Replaced by `aiSearch.balanceAtLimit`. Delete it, or wire it as the no-date fallback. |
| `billing.limitHelp.max_ai_*_per_month` (10 keys: text_improve, chat, chat_consumer, chat_venue, chat_experience, search, support, translate, accommodation_import, faq_draft) | «La cuota se renueva al empezar cada mes.» / «… el mes siguiente.» | End each with «Es por mes calendario: se renueva el día 1 de cada mes a las 00:00 (hora de Argentina), no desde que contrataste ni desde tu primer uso.» `max_ai_chat_consumer_per_month` also says it is shared across alojamientos, locales and experiencias. |
| `billing.comparison.rowDesc.{aiTextImprove,aiTranslate,aiImport,aiChatOwner,aiChatListing}` | «… por mes …» | Add «por mes calendario». |
| `billing.comparison.note.aiChatTourist` | «Disponible en alojamientos que lo habilitaron» | «Total por mes calendario entre alojamientos, locales y experiencias que lo habilitaron» (D-1 makes the old text wrong). |
| `billing.comparison.note.aiSearch` | «Para usuarios registrados» | «Para usuarios registrados. Por mes calendario.» |
| `billing.comparison.limitLabel.max_ai_*`, `billing.comparison.row.ai*` | «… por mes» | Unchanged. These are short labels; the help, note and rowDesc texts carry the calendar wording. AC-8.3 still holds: no label implies purchase. |
| `host.properties.editor.aiTextImprove.error.LIMIT_REACHED` | «… o esperá el próximo mes.» | «… o esperá al día 1 del mes que viene (mes calendario).» |
| `apps/web/src/pages/[lang]/presentacion/{alojamientos,comer-y-salir,experiencias}/index.astro` (:340 / :309 / :306, hardcoded Spanish, AI chat add-on bullet) | «… cuando se agota la cuota de tu plan. Por mes.» | «… Por mes calendario.» Copy edit only. Moving these pages to i18n is out of scope. |
| Owner email (new) | n/a | Says «mes calendario» and the concrete reset date. |

Notes on the inventory:

- **Search command for the implementer.** Run it on the branch before closing and
  check every hit:

  ```bash
  git grep -n -i -E "IA[^\"]{0,80}(por mes|cada mes|mes siguiente|próximo mes|mensual)|(por mes|mensual)[^\"]{0,60} IA" -- packages/i18n/src/locales apps/web/src packages/notifications/src packages/help/content
  ```

  On 2026-11-28 `packages/help/content/es` had no AI-monthly-quota hit.
  `admin-common.json` is admin (out of scope).
- **en and pt.** Mirror every change in both, and keep the key sets identical. The
  i18n structure guards check structure, not content, so review the wording by
  hand.

### 11. Dependencies

- **External packages**: none.
- **Internal**:
  - `@repo/ai-core` gains a `@repo/utils` workspace dependency.
  - `@repo/schemas` gets new schemas, `@repo/notifications` a new type and
    template, and `@repo/utils` a threshold helper.
  - `apps/api`: route, service, finalize, gates.
  - `apps/web`: hook, counter, cards, widget, search panel.
  - `@repo/i18n`.

### 12. Risks & Mitigations

| ID | Risk | Prob. | Impact | Mitigation |
|---|---|---|---|---|
| R-1 | **Pre-existing race.** The count and the insert are not atomic. Two concurrent turns at 9/10 can both pass, ending at 11/10, and the counter can show a balance that is off by the number of in-flight turns. | M | L | Accepted (out of scope). The UI copy never promises exactness ("Te quedan", not a guarantee). `remaining` clamps at 0. The refetch after `done` corrects the display. The outbox UNIQUE key makes the EMAIL side race-free. |
| R-2 | **Transition month (D-1).** A tourist who used up to 3 × limit before the release is over the unified limit and is blocked for the rest of the month. Free goes from effectively 3 × 10 to 10. | H (for heavy users) | M | Owner accepted it. AC-2.4 guarantees a sane UI. Release early in a month to shorten the window, if the owner prefers (see OQ-2). The What's New entry and the plan notes explain the single balance. |
| R-3 | **Transition month (D-2).** Moving the window by 3 h drops rows created between `00:00Z` and `03:00Z` on the 1st from the current month, and adds the last 3 h of the previous UTC month to the previous AR month. | H | L | Negligible: at most 3 hours of usage shifts once. Admin reports and the cost ceiling move too (D-2b), so all AI numbers share one month. |
| R-4 | **Notification storm.** Many owners cross 80% on the same day, or the job retries. | L | M | At most 2 emails per owner, vertical, month and distinct limit value (OQ-3); without plan changes, 6 maximum. The UNIQUE dedup key covers retries, parallel instances and concurrent finalizers. The enqueue is detached and failure-tolerant. |
| R-5 | **Owner and tourist are the same account.** An owner chatting on their own listing writes a row with `user_id = consumer_user_id = owner`. It consumes their owner quota AND their tourist balance, and can trigger their own threshold email. | M | L | This is consistent with HOS-2095's one-row model and is documented. Tests cover it (AC-T-6). No special-casing, because testing your own chat costs real quota. |
| R-6 | **Limit raised mid-month after an email.** The occurrence key carries the limit (OQ-3), so a new limit re-arms 80% and 100%. Down-and-up plan changes can add emails, bounded by one per threshold per distinct limit value per month. | M | L | Owner decision OQ-3. Covered by AC-6.4b. |
| R-7 | **Counter and gate disagree** because of different code paths. | L | M | The endpoint calls the SAME `getMonthlyCallCount` + effective-set limit read + `TOURIST_CHAT_QUOTA_FEATURES` as the gate. An integration test asserts that the endpoint reports `remaining = 0` exactly when the gate refuses. |
| R-8 | **Browser time zone shows the wrong reset day.** | M | L | Format with an explicit `timeZone` (AC-3.9) and test with `TZ` forced. |
| R-9 | **Extra load:** one GET per chat open and per turn, plus one COUNT per owner turn. | M | L | Indexed counts, cached effective set, `scope` keeps tourist calls to 1 effective-set read + 2 counts. No polling. |

### 13. Performance Considerations

- **Expected load**: one `GET ai-usage` per chat or search panel open plus one per
  completed turn. One `COUNT` per chat turn for thresholds.
- **Bottlenecks**:
  - `feature IN (3)` on `aiUsage_consumerUserId_feature_created_idx` stays an
    index range scan.
  - The legacy `OR (consumer IS NULL AND user_id = X)` branch uses the other
    index.
  - Run `EXPLAIN` once on staging data to confirm.
- **Optimization**: none beyond `scope`. Do not cache balances, because a cached
  balance is a wrong balance.
- **Monitoring**:
  - Log `ai-quota-threshold: enqueued|duplicate|failed` at info, info and warn
    respectively.
  - PostHog: `ai_quota_counter_upsell_clicked` and
    `ai_chat_owner_limit_consult_clicked`, if the analytics taxonomy allows. Check
    `packages/analytics` before adding events.

## 14. Testing Strategy

The CLAUDE.md rules apply: AAA, no `.only`, no hard `.skip`, and ≥ 90% coverage on
new code. Do NOT run whole-package suites locally; run the touched files and let CI
run the rest. Integration tests that need a DB must not silently skip:
`isDbAvailable()` exits 0, so assert the test count is > 0.

### 14.1 Unit tests

- **`getQuotaMonthRange`** (`packages/ai-core/test/usage/reporting/month-range.test.ts`):
  - **AC-T-1**: `2026-11-30T23:30:00-03:00` gives November, with `monthStart
    2026-11-01T03:00Z` and `monthEnd 2026-12-01T03:00Z`.
  - **AC-T-2**: `2026-12-01T00:30:00-03:00` gives December.
  - The exact boundary `2026-12-01T03:00:00.000Z` belongs to December (half-open
    interval).
  - `2026-12-01T02:59:59.999Z` belongs to November.
  - Year rollover: `2026-12-31T22:00-03:00` gives `monthEnd 2027-01-01T03:00Z`.
  - February in a leap year: `2028-02-29T23:59-03:00` belongs to February.
  - Run the suite under `TZ=UTC` and `TZ=America/Argentina/Buenos_Aires` (a
    `describe.each` that sets `process.env.TZ`, or a test-script matrix). The
    results must be identical (AC-1.6).
- **`getMonthlyCallCount`**: it passes the AR window and `features` to storage.
  Use a storage mock, and check that the arguments are the exact instants.
- **`countAiUsageForUserFeatureMonth`** (integration with DB): `features IN`, the
  status filter, the consumer and legacy-null branches, and that a user's
  owner-billed rows are excluded with `keyedBy: 'consumer'`.
- **`TOURIST_CHAT_QUOTA_FEATURES`**: it equals
  `new Set(Object.values(CHAT_FEATURE_BY_ENTITY_TYPE))`.
- **`toAiQuotaBalance`**:
  - sentinel or `Infinity` gives `unlimited`;
  - `0` gives metered with limit 0;
  - `used > limit` gives `remaining 0`.
- **`resolveAiQuotaThreshold`**:
  - limit 50: used 39 gives null, 40 gives 80, 49 gives 80, 50 gives 100, 51 gives
    100;
  - limit 1: 0 gives null, 1 gives 100;
  - limit 4: `ceil(3.2) = 4` is 100, so 3 gives null;
  - limit 0 gives null, and unlimited gives null.
- **Dedup key**: the same owner, vertical, threshold and month give the same key;
  another month, vertical or threshold gives a different key.
- **`formatAiQuotaResetDate`**: `2026-12-01T03:00Z` renders "1 de diciembre" (es),
  "December 1" (en) and "1 de dezembro" (pt) with `process.env.TZ =
  'America/Los_Angeles'`.

### 14.2 API integration tests

Use `apps/api` test conventions: mock `@repo/db` where those tests do, or a real
DB for count tests.

- **Endpoint**:
  - 401 for no session and for a guest actor;
  - 400 for a missing or invalid `scope`;
  - `scope=tourist` shape and values with seeded rows across the 3 chat features
    plus `search`;
  - `scope=owner` returns only the entitled verticals;
  - unlimited serializes as `kind: 'unlimited'`;
  - 500 without an echoed message when the effective-set port throws.
- **Endpoint/gate parity (R-7)**: seed 9 counted rows across features at limit 10.
  The endpoint says `remaining 1`, the gate allows. Seed 1 more: the endpoint says
  `remaining 0`, the gate refuses with `currentCount 10`.
- **Chat gates**:
  - AC-2.1 cross-vertical sum;
  - AC-2.3 owner per vertical;
  - AC-5.1 owner refusal message key and `limitKey`;
  - **AC-5.3**: after an owner refusal, the tourist count is unchanged and the
    tourist gate was not evaluated (spy).
- **Finalize thresholds**:
  - counted status at 40/50 enqueues one 80 row;
  - a second call is `DUPLICATE`;
  - 50/50 enqueues 100;
  - `error` status enqueues nothing;
  - an enqueue that throws does not change finalize's return or persistence;
  - concurrent finalizers (two `Promise.all`) produce one outbox row (real DB,
    UNIQUE index).
- **AC-T-6 (same account)**: an owner chatting on their own listing increments
  both their owner and tourist counts by 1.
- **Notifications package**:
  - the renderer renders 80 and 100 for each vertical;
  - the subject builder;
  - the category is TRANSACTIONAL;
  - `createOutboxOptOutReader` returns "not opted out" for an owner with reminders
    off;
  - the catalog and layout guards pass.

### 14.3 Web component tests (Vitest + testing-library)

- `AiQuotaCounter`: one test per state in §4.1, plus `used > limit`, plus the
  upsell appearing only when a higher catalog plan exists. Use a fixture catalog
  with plan names, and assert that the name comes from the fixture, not a literal.
- `AiChatWidget`:
  - fetches usage only for signed-in viewers;
  - the counter appears after load;
  - refresh after `done`;
  - the owner-limit branch renders the message and a Consultar button that calls
    `openListingContactPanel`;
  - no button when `canConsult` is false;
  - the tourist at-limit branch shows the date.
- `SearchChatPanel`: a 403 `LIMIT_REACHED` renders the translated at-limit text,
  never the raw `chat.error` (regression test for AC-4.3, written before the fix).
- `AiChatUsageStatCard`: normal, near, at-limit, unlimited, not-entitled (absent)
  and error.
- `AiChatGuestUpsell`: calendar-month copy, and no fetch.
- The i18n guards: client namespaces, and key parity es/en/pt.

### 14.4 E2E (Playwright, `apps/e2e`), if practical

- One P1 flow: a seeded `tourist-free@local.test` with a pre-seeded `ai_usage`
  count near the limit opens a listing chat. It sees «Te quedan N de M» with the
  near-limit style and the upsell plan name from the seeded catalog.
- The email itself is verified in the staging smoke, not in e2e.

## 15. Smoke recommendation

Recommend **`status-needs-smoke-staging`**:

- The owner emails go through the real outbox sender and Resend. Rendering,
  delivery and the TRANSACTIONAL bypass of opt-out cannot be proven by unit tests.
- The counters depend on a real catalog and real effective sets, including a Tourist
  VIP account and an inheriting owner.

Smoke steps:

1. As a Free tourist, read the counter on an accommodation, a venue and an
   experience, and confirm it is one shared balance.
2. As an owner with a low limit, cross 80% and 100%. Confirm one email each, and
   that a second crossing sends nothing.
3. Hit the owner limit as a tourist. Check the Consultar CTA.
4. Check the dashboard cards in the 3 owner dashboards.

The month boundary itself cannot be smoked in real time. It is proven by the unit
tests in §14.1 with fixed instants and a forced `TZ`. `status-needs-smoke-prod` is
NOT needed: this is not billing core (no checkout, webhook, billing cron or refund).

## Implementation Approach

The plugin refines this after approval. Each phase ends green (typecheck, lint,
tests of the touched files).

### Phase 1: Core (ai-core, schemas, utils)

1. [ ] `getQuotaMonthRange` + `@repo/utils` dependency + `getMonthlyCallCount`
   switch + JSDoc decision update + month tests (AC-T-1/2, TZ matrix).
2. [ ] `features` in `countAiUsageForUserFeatureMonth` and `getMonthlyCallCount`,
   with all call sites migrated, and DB integration tests.
3. [ ] `resolveAiQuotaThreshold` + `AI_QUOTA_NEAR_LIMIT_RATIO` in `@repo/utils`,
   with tests.
4. [ ] `AiUsage*` Zod schemas in `@repo/schemas`, with tests.

### Phase 2: API

5. [ ] `ai-quota-catalog.ts`: `TOURIST_CHAT_QUOTA_FEATURES`, and move
   `OWNER_CHAT_LIMIT_BY_ENTITY_TYPE` there. `countFeatures` in
   `evaluateAiQuota`/`enforceAiQuota`.
6. [ ] `chat.ts`: unified tourist gate, `ownerLimitReached` key, gate-order
   comment + tests (AC-2.x, AC-5.1, AC-5.3).
7. [ ] `services/ai-quota-balance.ts` + `GET /protected/users/me/ai-usage` route,
   with tests and parity test (R-7).
8. [ ] Notification plumbing: type, payload, category, subject, template,
   renderer, catalog entry and layout declaration, with tests.
9. [ ] `ai-quota-threshold-notice.ts` + finalize wiring (`ownerChatLimit` input,
   detached call), with tests including concurrency.

### Phase 3: Web

10. [ ] `aiUsageApi`, `useAiUsage`, `formatAiQuotaResetDate`, with tests.
11. [ ] `AiQuotaCounter` + CSS Module + chat widget integration (counter,
    at-limit, owner-limit + Consultar), trimming `use-listing-chat-plan.ts`.
12. [ ] `SearchChatPanel` counter + 403 regression fix (AC-4.3).
13. [ ] `AiChatUsageStatCard` in `HostDashboard` and `OwnerListingDashboard`.

### Phase 4: Copy, docs, polish

14. [ ] i18n: new keys + the changed-keys inventory (§10.2) in es, en and pt, plus
    the presentation pages copy, and the grep sweep.
15. [ ] Docs: update `packages/ai-core` docs/CLAUDE notes that say "calendar-month
    UTC", and `apps/api/docs` if the AI quota section names the period.
16. [ ] What's New: the entry is written at smoke sign-off (`smoke-tanda`
    Phase 2b), not by hand here.
17. [ ] Optional e2e P1 flow.

## Internal Review Notes

Four review passes were run over this draft.

**Pass 1: completeness for a junior.**

- Every AC names the concrete number, key or file it is checked against.
- Every new artifact has a proposed path.
- Gaps found and fixed:
  - (a) The draft first said "reuse the PLAN_DOWNGRADE_LIMIT_WARNING delivery
    path". It has no producer, so it cannot be followed. §6 now says so and points
    to the outbox and `trial-campaign-renderers.tsx`.
  - (b) It did not say which dashboards exist. Added `host-dashboard`,
    `tablero-locales` and `tablero-experiencias` with their islands.
  - (c) A junior could format the reset date in the browser's zone. AC-3.9 and
    R-8 were added.
  - (d) `buildScheduleOccurrence` rejects `:` in `subjectKind`. The key example
    now says to use `aiquota`.

**Pass 2: coherence with repo patterns.**

- Checked against the repo rules:
  - routes via `createProtectedRoute`;
  - Zod in `@repo/schemas`;
  - RO-RO helpers;
  - error-contract order and R1b;
  - session-blind pages (the counter and card are islands; static pages get only
    static "día 1" wording, AC-8.2);
  - CSS Modules on web;
  - catalog names for the upsell (§4.3, no hardcoded plan);
  - `PermissionEnum` not needed (own data);
  - outbox capture-at-enqueue and the UNIQUE dedup;
  - `check-local-date-math.sh`.
- Not followed on purpose: `ai-cost-alert.service.ts`'s SELECT-then-send dedup,
  which is racy.
- Two items need the owner's or a reviewer's OK because they change patterns:
  - the new `@repo/utils` dependency in ai-core (internal, no cycle);
  - trimming `use-listing-chat-plan.ts`.

**Pass 3: external docs.** Not applicable. There is no new library or API. `Intl`
time-zone formatting is a platform feature already used in
`ConversationInbox.client.tsx`.

**Pass 4: testability.**

- Every AC maps to a test in §14, and every month edge has a fixed instant.
- The TZ matrix proves process-zone independence.
- The gate-order invariant (AC-5.3) and endpoint/gate parity (R-7) have dedicated
  tests, because nothing else would catch a regression there.
- AC-8.x (copy) is partly manual: the i18n guards see structure, not content. A
  reviewer checklist item plus the grep command in §10.2 covers it.
- The email is verified by the renderer tests plus the staging smoke.

## Open Questions (owner)

- **OQ-1. Admin reporting period.** RESOLVED 2026-11-28 (D-2b): the owner requires
  one month definition everywhere; all AI windows move to Argentina time.
- **OQ-2. Release timing for the unified balance.** RESOLVED 2026-11-28: ship when
  ready, no month-start window. The transition effect (R-2) is accepted.
- **OQ-3. Emails after a mid-month upgrade.** If an owner upgrades after the 80% or
  100% email, should a new limit re-arm the thresholds for that month?
  - RESOLVED 2026-11-28: yes. The limit value is part of the dedup occurrence, so
    a new limit re-arms 80% and 100% (AC-6.4b).
