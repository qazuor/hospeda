# HOS-2674: Visible AI quota balance, calendar month in Argentina time, and owner quota alerts

## Progress: 0/63 tasks (0%)

**Average Complexity:** 2.4/3 (max)
**Critical Path:** T-001 -> T-004 -> T-006 -> T-011 -> T-013 -> T-014 -> T-032 -> T-063 (8 steps)
**Parallel Tracks:** 15 tasks start with no dependencies; 8 execution levels

Functional groups (tag `grp:*`): ai-core (month range + unified count), gates, endpoint, owner-refusal, web-counter, web-search, copy, emails, owner-panel, guard, docs. Task T-060 (e2e) is optional per spec 14.4.

---

### Setup Phase

- [ ] **T-001** (complexity: 1) - Add @repo/utils workspace dependency to @repo/ai-core
  - Add `"@repo/utils": "workspace:*"` to packages/ai-core/package.json (spec 7.1; internal dep, no cycl...
  - Tags: ai-core, deps, grp:ai-core
  - Blocked by: none
  - Blocks: T-004

- [ ] **T-002** (complexity: 2) - Add resolveAiQuotaThreshold and AI_QUOTA_NEAR_LIMIT_RATIO to @repo/utils
  - Create packages/utils/src/ai-quota-threshold.ts exporting `AI_QUOTA_NEAR_LIMIT_RATIO = 0.8` and pure...
  - Tags: utils, grp:shared, AC-6.1, AC-6.3, AC-6.6
  - Blocked by: none
  - Blocks: T-030, T-039, T-053

- [ ] **T-003** (complexity: 3) - Add AiUsage* Zod schemas to @repo/schemas
  - Create packages/schemas/src/entities/ai/ai-usage-balance.schema.ts with AiQuotaBalanceSchema (discri...
  - Tags: schemas, grp:endpoint, AC-2.4, AC-7.4
  - Blocked by: none
  - Blocks: T-018, T-021, T-035

- [ ] **T-024** (complexity: 2) - Add AI_CHAT_QUOTA_THRESHOLD notification type, payload and TRANSACTIONAL category
  - packages/notifications/src/types/notification.types.ts: NotificationType.AI_CHAT_QUOTA_THRESHOLD = '...
  - Tags: notifications, grp:emails, AC-6.9
  - Blocked by: none
  - Blocks: T-025, T-026, T-029

### Core Phase

- [ ] **T-004** (complexity: 3) - Add getQuotaMonthRange (Argentina calendar month) to ai-core month-range
  - In packages/ai-core/src/usage/reporting/month-range.ts add `getQuotaMonthRange({ now }): { monthStar...
  - Tags: ai-core, grp:ai-core, AC-1.1, AC-1.2, AC-1.3, AC-1.4, AC-T-1, AC-T-2
  - Blocked by: T-001
  - Blocks: T-005, T-006, T-007, T-019, T-029

- [ ] **T-005** (complexity: 2) - Add TZ-matrix test proving the quota month is process-timezone independent
  - Add a describe.each over process.env.TZ in ['UTC','America/Argentina/Buenos_Aires'] (or a test-scrip...
  - Tags: ai-core, grp:ai-core, AC-1.6
  - Blocked by: T-004
  - Blocks: none

- [ ] **T-006** (complexity: 2) - Switch getMonthlyCallCount to getQuotaMonthRange
  - In packages/ai-core/src/usage/reporting/monthly-call-count.ts replace the getUTCFullYear/getUTCMonth...
  - Tags: ai-core, grp:ai-core, AC-1.5
  - Blocked by: T-004
  - Blocks: T-008, T-011

- [ ] **T-007** (complexity: 3) - Move operator cost ceiling and admin usage reporting to the quota month (D-2b)
  - packages/ai-core/src/usage/ceiling.ts (~:263) and packages/ai-core/src/usage/reporting/usage-reporti...
  - Tags: ai-core, grp:ai-core, D-2b
  - Blocked by: T-004
  - Blocks: T-008, T-057

- [ ] **T-009** (complexity: 3) - Support `features` (feature IN) in countAiUsageForUserFeatureMonth
  - In packages/ai-core/src/storage/usage.queries.ts change CountAiUsageForUserFeatureMonthInput `featur...
  - Tags: ai-core, grp:ai-core, AC-2.1, AC-2.2
  - Blocked by: none
  - Blocks: T-010, T-011, T-059

- [ ] **T-011** (complexity: 3) - Replace `feature` with `features` in GetMonthlyCallCountInput and migrate callers
  - packages/ai-core/src/usage/reporting/monthly-call-count.ts: GetMonthlyCallCountInput gets `features`...
  - Tags: ai-core, grp:ai-core, AC-2.1
  - Blocked by: T-006, T-009
  - Blocks: T-013, T-019, T-030

- [ ] **T-012** (complexity: 2) - Add TOURIST_CHAT_QUOTA_FEATURES and relocate OWNER_CHAT_LIMIT_BY_ENTITY_TYPE
  - In apps/api/src/utils/listing-access/ai-quota-catalog.ts add `TOURIST_CHAT_QUOTA_FEATURES = ['chat',...
  - Tags: api, grp:gates, AC-2.1, AC-2.3
  - Blocked by: none
  - Blocks: T-013, T-019

- [ ] **T-013** (complexity: 3) - Add countFeatures to evaluateAiQuota and enforceAiQuota
  - apps/api/src/utils/listing-access/ai-quota-gate.ts: add optional `countFeatures?: readonly AiFeature...
  - Tags: api, grp:gates, AC-2.1, AC-2.3
  - Blocked by: T-011, T-012
  - Blocks: T-014

- [ ] **T-014** (complexity: 3) - Unify the tourist chat gate in chat.ts and document gate order
  - apps/api/src/routes/ai/protected/chat.ts (~:198-224): tourist gate passes `countFeatures: TOURIST_CH...
  - Tags: api, grp:gates, AC-2.1, AC-2.2, AC-2.3, AC-2.4, AC-5.3
  - Blocked by: T-013
  - Blocks: T-015, T-022, T-023, T-032

- [ ] **T-015** (complexity: 2) - Use ownerLimitReached message key at the owner gate
  - chat.ts:209 `limitMessage: 'accommodations.aiChat.ownerLimitReached'` replacing the literal Spanish ...
  - Tags: api, grp:owner-refusal, AC-5.1, AC-5.4
  - Blocked by: T-014
  - Blocks: T-016

- [ ] **T-017** (complexity: 2) - Add ownerLimitReached and ownerLimitConsultCta keys (es/en/pt)
  - Add accommodations.aiChat.ownerLimitReached (vertical-neutral 'ficha': es «Esta ficha alcanzó su lím...
  - Tags: i18n, grp:owner-refusal, AC-5.1, AC-5.2, AC-5.5
  - Blocked by: none
  - Blocks: T-042

- [ ] **T-018** (complexity: 2) - Add toAiQuotaBalance pure helper
  - Create apps/api/src/services/ai-quota-balance.ts with RO-RO `toAiQuotaBalance({ used, limit }): AiQu...
  - Tags: api, grp:endpoint, AC-2.4, AC-7.4
  - Blocked by: T-003
  - Blocks: T-019

- [ ] **T-019** (complexity: 3) - Implement readAiQuotaBalances for scope=tourist
  - In apps/api/src/services/ai-quota-balance.ts add `readAiQuotaBalances({ userId, scope, now, ports })...
  - Tags: api, grp:endpoint, AC-2.1, AC-3.1, AC-4.1
  - Blocked by: T-018, T-011, T-012, T-004
  - Blocks: T-020

- [ ] **T-020** (complexity: 3) - Implement readAiQuotaBalances for scope=owner
  - Owner branch: for accommodation, venue and experience read the effective set, and when resolveEntitl...
  - Tags: api, grp:endpoint, AC-7.1, AC-7.5
  - Blocked by: T-019
  - Blocks: T-021

- [ ] **T-025** (complexity: 2) - Add subject builder variants for the quota email (80 and 100)
  - packages/notifications/src/utils/subject-builder.ts: subject for AI_CHAT_QUOTA_THRESHOLD with two va...
  - Tags: notifications, grp:emails, AC-6.10
  - Blocked by: T-024
  - Blocks: T-027

- [ ] **T-026** (complexity: 3) - Create React Email template for the AI quota threshold mail
  - New template under packages/notifications/src/templates/ (new `ai/` folder, or next to subscription/...
  - Tags: notifications, grp:emails, AC-6.10
  - Blocked by: T-024
  - Blocks: T-027, T-058

- [ ] **T-027** (complexity: 3) - Register the outbox renderer for ai_chat_quota_threshold
  - packages/notifications/src/services/outbox/: new renderer file registered by template id in email-ou...
  - Tags: notifications, grp:emails, AC-6.9, AC-6.10
  - Blocked by: T-025, T-026
  - Blocks: T-028

- [ ] **T-028** (complexity: 2) - Add notification catalog entry and layout declaration
  - Add the catalog entry with scenarios `80` and `100` for each vertical label plus the layout declarat...
  - Tags: notifications, grp:emails
  - Blocked by: T-027
  - Blocks: none

- [ ] **T-029** (complexity: 2) - Build the quota-threshold dedup key helper
  - In apps/api/src/services/ai-quota-threshold/ add a pure builder: buildEmailDedupKey({ recipient: own...
  - Tags: api, grp:emails, AC-6.1, AC-6.4, AC-6.4b
  - Blocked by: T-024, T-004
  - Blocks: T-030

- [ ] **T-030** (complexity: 3) - Implement enqueueOwnerAiQuotaThresholdNotice (happy path)
  - Create apps/api/src/services/ai-quota-threshold/ai-quota-threshold-notice.ts `enqueueOwnerAiQuotaThr...
  - Tags: api, grp:emails, AC-6.1, AC-6.2, AC-6.3, AC-6.5, AC-6.6
  - Blocked by: T-002, T-029, T-011
  - Blocks: T-031

- [ ] **T-031** (complexity: 2) - Handle duplicate, no-recipient and failure statuses in the notice service
  - Map enqueued:false -> DUPLICATE (info log, expected), missing email -> NO_RECIPIENT (log), thrown er...
  - Tags: api, grp:emails, AC-6.2, AC-6.4, AC-6.4b, AC-6.8
  - Blocked by: T-030
  - Blocks: T-032

- [ ] **T-034** (complexity: 3) - Add formatAiQuotaResetDate and guest reset-boundary helpers (web)
  - New helper in apps/web/src/lib/ (e.g. ai-quota-reset-date.ts): `formatAiQuotaResetDate({ resetsAt, l...
  - Tags: web, grp:web-counter, AC-3.8, AC-3.9
  - Blocked by: none
  - Blocks: T-039, T-053

- [ ] **T-035** (complexity: 1) - Add aiUsageApi.getMine client
  - apps/web/src/lib/api/endpoints-protected.ts: `aiUsageApi.getMine({ scope })` calling GET /api/v1/pro...
  - Tags: web, grp:web-counter
  - Blocked by: T-003
  - Blocks: T-036

- [ ] **T-036** (complexity: 3) - Add useAiUsage hook
  - apps/web/src/hooks/use-ai-usage.ts: `useAiUsage({ apiUrl, scope, enabled })` returns { status: 'idle...
  - Tags: web, grp:web-counter, AC-3.6, AC-3.7, AC-3.8
  - Blocked by: T-035
  - Blocks: T-040, T-045, T-053

- [ ] **T-037** (complexity: 2) - Resolve the tourist upsell plan from the catalog
  - Pure helper (apps/web/src/lib/) implementing spec 4.3: from fetchPublicPlans({ vertical: 'tourist' }...
  - Tags: web, grp:web-counter, AC-3.2, AC-4.2
  - Blocked by: none
  - Blocks: T-039

- [ ] **T-038** (complexity: 3) - Add balance/at-limit/upsell keys for chat and search (es/en/pt)
  - Add to packages/i18n locales es/en/pt: accommodations.aiChat.{balance,balanceResets,balanceAtLimit,b...
  - Tags: i18n, grp:web-counter, AC-3.1, AC-3.5, AC-4.1, AC-4.3
  - Blocked by: none
  - Blocks: T-039, T-043, T-050

- [ ] **T-039** (complexity: 3) - Build AiQuotaCounter presentational component and CSS Module
  - apps/web/src/components/accommodation/AiQuotaCounter.tsx (+ AiQuotaCounter.module.css, tokens only, ...
  - Tags: web, grp:web-counter, AC-3.1, AC-3.2, AC-3.3, AC-3.4, AC-4.2
  - Blocked by: T-002, T-034, T-037, T-038
  - Blocks: T-040, T-045, T-056

- [ ] **T-052** (complexity: 2) - Add account.dashboard.aiChatUsage.* keys (es/en/pt)
  - Keys title, used, unlimited, resets, nearLimit, atLimit, cta (spec 10.1) in es/en/pt with _one/_othe...
  - Tags: i18n, grp:owner-panel, AC-7.1, AC-7.3, AC-7.4
  - Blocked by: none
  - Blocks: T-053

### Integration Phase

- [ ] **T-021** (complexity: 3) - Add GET /protected/users/me/ai-usage route
  - Create apps/api/src/routes/user/protected/ai-usage.ts via createProtectedRoute (requestQuery AiUsage...
  - Tags: api, grp:endpoint, AC-3.1, AC-7.1
  - Blocked by: T-020, T-003
  - Blocks: T-022, T-062

- [ ] **T-032** (complexity: 3) - Wire threshold check into finalizeChatTurn (detached)
  - apps/api/src/routes/ai/protected/chat.finalize.ts: add `ownerChatLimit: number` to FinalizeChatTurnI...
  - Tags: api, grp:emails, AC-6.7, AC-6.8
  - Blocked by: T-031, T-014
  - Blocks: T-033, T-063

- [ ] **T-040** (complexity: 3) - Integrate counter into AiChatWidget with refresh
  - apps/web/src/components/accommodation/AiChatWidget.tsx: call useAiUsage({ scope:'tourist', enabled: ...
  - Tags: web, grp:web-counter, AC-3.1, AC-3.6, AC-3.7, AC-3.8
  - Blocked by: T-039, T-036
  - Blocks: T-041, T-047, T-060

- [ ] **T-041** (complexity: 3) - AiChatWidget at-limit and limit-0 states with disabled composer
  - AiChatWidget.tsx refusal UI (~:304-327): at used >= limit or limit 0 show balanceAtLimit with the re...
  - Tags: web, grp:web-counter, AC-3.4, AC-3.5
  - Blocked by: T-040
  - Blocks: T-042

- [ ] **T-042** (complexity: 3) - AiChatWidget owner-limit branch with Consultar CTA
  - AiChatWidget.tsx: branch for errorCode === 'LIMIT_REACHED' && errorMessage === 'accommodations.aiCha...
  - Tags: web, grp:owner-refusal, AC-5.1, AC-5.2, AC-5.5
  - Blocked by: T-041, T-017
  - Blocks: T-056, T-063

- [ ] **T-043** (complexity: 2) - Calendar-month copy and no-fetch test for AiChatGuestUpsell
  - apps/web/src/components/accommodation/AiChatGuestUpsell.tsx keeps showing the floor-plan allowance f...
  - Tags: web, grp:web-counter, AC-3.8, AC-8.1
  - Blocked by: T-038
  - Blocks: none

- [ ] **T-045** (complexity: 3) - Fix SearchChatPanel 403 mapping with translated at-limit message
  - apps/web/src/components/ai-search/SearchChatPanel.client.tsx:248-259: map 403 LIMIT_REACHED to aiSea...
  - Tags: web, grp:web-search, AC-4.3
  - Blocked by: T-044, T-039, T-036
  - Blocks: T-046

- [ ] **T-046** (complexity: 3) - Add AI search counter to SearchChatPanel with refresh
  - SearchChatPanel.client.tsx (+ SearchChatPanel.module.css): on mount, signed-in viewers call useAiUsa...
  - Tags: web, grp:web-search, AC-4.1, AC-4.2, AC-4.4
  - Blocked by: T-045
  - Blocks: T-063

- [ ] **T-048** (complexity: 3) - Calendar-month wording for billing.limitHelp.max_ai_*_per_month (10 keys, es/en/pt)
  - Per spec 10.2: end each of the 10 billing.limitHelp.max_ai_*_per_month texts (text_improve, chat, ch...
  - Tags: i18n, grp:copy, AC-8.1, AC-8.3
  - Blocked by: none
  - Blocks: T-058

- [ ] **T-049** (complexity: 2) - Calendar-month wording for billing.comparison rowDesc and notes (es/en/pt)
  - billing.comparison.rowDesc.{aiTextImprove,aiTranslate,aiImport,aiChatOwner,aiChatListing} add «por m...
  - Tags: i18n, grp:copy, AC-8.1, AC-8.2
  - Blocked by: none
  - Blocks: T-058

- [ ] **T-050** (complexity: 3) - Calendar-month wording for chat, search and editor error keys (es/en/pt)
  - Spec 10.2 rows: accommodations.aiChat.monthlyAllowance_{one,other} (remove if unused else reword «… ...
  - Tags: i18n, grp:copy, AC-8.1, AC-8.3
  - Blocked by: T-038
  - Blocks: T-058

- [ ] **T-051** (complexity: 1) - Add «por mes calendario» to presentation pages AI chat bullets
  - Copy edit only, hardcoded Spanish: apps/web/src/pages/[lang]/presentacion/{alojamientos (:340), come...
  - Tags: web, grp:copy, AC-8.1, AC-8.2
  - Blocked by: none
  - Blocks: T-058

- [ ] **T-053** (complexity: 3) - Build AiChatUsageStatCard island component
  - apps/web/src/components/account/dashboard/AiChatUsageStatCard.client.tsx following HostPlanStatCard....
  - Tags: web, grp:owner-panel, AC-7.1, AC-7.3, AC-7.4, AC-7.5, AC-7.6
  - Blocked by: T-036, T-002, T-034, T-052
  - Blocks: T-054, T-055

- [ ] **T-054** (complexity: 2) - Mount AiChatUsageStatCard in HostDashboard (accommodation)
  - apps/web/src/components/host/HostDashboard.client.tsx renders the card next to HostPlanStatCard for ...
  - Tags: web, grp:owner-panel, AC-7.1, AC-7.6
  - Blocked by: T-053
  - Blocks: T-063

- [ ] **T-055** (complexity: 2) - Mount AiChatUsageStatCard in OwnerListingDashboard (venue/experience)
  - apps/web/src/components/account/dashboard/OwnerListingDashboard.client.tsx (rendered by OwnerDashboa...
  - Tags: web, grp:owner-panel, AC-7.2
  - Blocked by: T-053
  - Blocks: T-063

- [ ] **T-056** (complexity: 2) - Check analytics taxonomy and add upsell/consult click events
  - Check packages/analytics for the taxonomy; if allowed add `ai_quota_counter_upsell_clicked` and `ai_...
  - Tags: web, analytics, grp:web-counter
  - Blocked by: T-042, T-039
  - Blocks: none

### Testing Phase

- [ ] **T-010** (complexity: 3) - DB integration tests for multi-feature counting
  - Add integration tests (real DB) for countAiUsageForUserFeatureMonth: features IN over chat/chat_venu...
  - Tags: ai-core, grp:ai-core, AC-2.1, AC-2.2, AC-2.3
  - Blocked by: T-009
  - Blocks: none

- [ ] **T-016** (complexity: 2) - Test gate order: owner refusal never touches the tourist balance
  - Add a test that after an owner-gate refusal (a) the tourist gate was not evaluated (spy on evaluateA...
  - Tags: api, grp:owner-refusal, AC-5.3
  - Blocked by: T-015
  - Blocks: none

- [ ] **T-022** (complexity: 3) - Endpoint/gate parity integration test (R-7)
  - Seed 9 counted rows across the 3 chat features at limit 10: endpoint reports remaining 1 and the gat...
  - Tags: api, grp:endpoint, R-7, AC-2.1
  - Blocked by: T-021, T-014
  - Blocks: none

- [ ] **T-023** (complexity: 2) - Test owner chatting on own listing consumes both counts (AC-T-6)
  - Add an API test: an owner chatting on their own listing writes one ai_usage row (user_id = consumer_...
  - Tags: api, grp:gates, AC-T-6, R-5
  - Blocked by: T-014
  - Blocks: none

- [ ] **T-033** (complexity: 2) - Concurrency test: parallel finalizers produce one outbox row
  - Real-DB test: two finalizers via Promise.all crossing the same threshold produce exactly one email_o...
  - Tags: api, grp:emails, AC-6.2
  - Blocked by: T-032
  - Blocks: none

- [ ] **T-044** (complexity: 2) - Write failing regression test for SearchChatPanel 403 LIMIT_REACHED
  - Before any fix (bug-fix rule), add a SearchChatPanel test: a 403 LIMIT_REACHED response must render ...
  - Tags: web, grp:web-search, AC-4.3
  - Blocked by: none
  - Blocks: T-045

- [ ] **T-057** (complexity: 2) - Guard test: no UTC-month derivation in AI code paths
  - Add a static guard test that fails if any file under packages/ai-core/src or the AI-quota files of a...
  - Tags: guard, grp:guard, AC-1.5, AC-1.6, D-2b
  - Blocked by: T-008, T-007
  - Blocks: none

- [ ] **T-058** (complexity: 2) - Copy sweep and reviewer checklist for AC-8.x
  - Run the spec 10.2 grep on the branch: git grep -n -i -E "IA[^\"]{0,80}(por mes|cada mes|mes siguient...
  - Tags: i18n, grp:copy, AC-8.1, AC-8.2, AC-8.3
  - Blocked by: T-048, T-049, T-050, T-051, T-026
  - Blocks: none

- [ ] **T-059** (complexity: 1) - Run EXPLAIN on staging data for feature IN counts
  - Read-only: run EXPLAIN (via hops psql on staging, never prod writes) for the feature IN (3) query on...
  - Tags: db, grp:ai-core, perf
  - Blocked by: T-009
  - Blocks: none

- [ ] **T-060** (complexity: 3) - Optional e2e P1: Free tourist sees counter near limit with catalog upsell
  - OPTIONAL (spec 14.4, if practical). apps/e2e Playwright flow: seeded tourist-free@local.test with pr...
  - Tags: e2e, grp:web-counter, optional, AC-3.2
  - Blocked by: T-040
  - Blocks: none

### Docs Phase

- [ ] **T-061** (complexity: 1) - Update ai-core docs that say calendar-month UTC
  - Update packages/ai-core CLAUDE.md/docs and any README that state 'calendar-month UTC' to describe th...
  - Tags: docs, grp:docs
  - Blocked by: T-008
  - Blocks: none

- [ ] **T-062** (complexity: 2) - Document the ai-usage endpoint and AI quota period in apps/api docs
  - apps/api/docs/route-architecture.md: add GET /api/v1/protected/users/me/ai-usage (scope tourist|owne...
  - Tags: docs, grp:docs
  - Blocked by: T-021
  - Blocks: none

- [ ] **T-063** (complexity: 1) - Record smoke gate: label status-needs-smoke-staging and smoke steps
  - Per spec 15: when opening the implementing PR, apply the status-needs-smoke-staging label to HOS-267...
  - Tags: docs, grp:docs, smoke
  - Blocked by: T-032, T-054, T-055, T-042, T-046
  - Blocks: none

### Cleanup Phase

- [ ] **T-008** (complexity: 2) - Remove getUtcMonthRange and dead UTC-month exports from ai-core
  - After the two switches, grep packages/ai-core (src + tests) and apps/api for remaining callers of ge...
  - Tags: ai-core, grp:ai-core, D-2b
  - Blocked by: T-006, T-007
  - Blocks: T-057, T-061

- [ ] **T-047** (complexity: 2) - Trim use-listing-chat-plan.ts quota derivation (needs owner OK)
  - apps/web/src/hooks/use-listing-chat-plan.ts: for signed-in users the allowance is superseded by useA...
  - Tags: web, grp:web-counter, pattern-change
  - Blocked by: T-040
  - Blocks: none

---

## Dependency Graph

Level 0: T-001, T-002, T-003, T-009, T-012, T-017, T-024, T-034, T-037, T-038, T-044, T-048, T-049, T-051, T-052
Level 1: T-004, T-010, T-018, T-025, T-026, T-035, T-039, T-043, T-050, T-059
Level 2: T-005, T-006, T-007, T-027, T-029, T-036, T-058
Level 3: T-008, T-011, T-028, T-040, T-045, T-053
Level 4: T-013, T-019, T-030, T-041, T-046, T-047, T-054, T-055, T-057, T-060, T-061
Level 5: T-014, T-020, T-031, T-042
Level 6: T-015, T-021, T-023, T-032, T-056
Level 7: T-016, T-022, T-033, T-062, T-063

## Suggested Start

Begin with **T-001** (complexity: 1) then **T-004** (getQuotaMonthRange): it is on the critical path and unblocks the month switch, ceiling, threshold dedup and the usage endpoint. In parallel, T-002, T-003, T-009, T-012, T-024 and the web helpers T-034/T-037 have no dependencies.

