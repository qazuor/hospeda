# HOS-2783: Per-key counting window (trial_period) and the WhatsApp trial limit

## Progress: 0/22 tasks (0%)

**Average Complexity:** 2.5/10
**Critical Path:** T-001 -> T-002 -> T-003 -> T-004 -> T-006 -> T-007 -> T-014 -> T-018 -> T-020 -> T-022

---

- [ ] **T-001** (complexity: 2) - Add COUNTING_WINDOWS and countingWindow to CatalogKeyDefinitionSchema
  - §6.2: key-attributes.ts closed list COUNTING_WINDOWS, CountingWindow, CountingWindowSchema; countingWindow nullable with superRefine (limit
  - Blocked by: none
  - Blocks: T-002

- [ ] **T-002** (complexity: 3) - Split key rows into KeyRow/LimitKeyRow, add window to the 27 limit rows, new trial key, enum and getLimitKeyCountingWindow
  - §6.2: toEntitlementDefinitions/toLimitDefinitions; 27 rows declare 'calendar_month'; max_whatsapp_interactions_per_trial (trial_period); Lim
  - Blocked by: T-001
  - Blocks: T-003, T-009, T-010, T-013, T-019, T-021

- [ ] **T-003** (complexity: 2) - Add catalog_key.counting_window column and CHECK; generator emits the column
  - §6.3.1/§6.3.3: catalog-key.dbschema.ts varchar(16) nullable + ck_catalog_key_counting_window; generate-catalog-sql.ts seventh column.
  - Blocked by: T-002
  - Blocks: T-004, T-006

- [ ] **T-004** (complexity: 3) - Teach G18 the single-equality UPDATE fold, with negative tests
  - §6.3.4/§6.3.5: check-catalog-sql.ts folds UPDATE SET literal WHERE col = literal; other UPDATE shapes still fail; rows inserted before lack
  - Blocked by: T-003
  - Blocks: T-006

- [ ] **T-005** (complexity: 2) - Add whatsapp_quota_consumption table schema
  - §6.6: packages/db/src/schemas/whatsapp/whatsapp-quota-consumption.dbschema.ts with FKs, unique ai_usage_id and inbound_message_id, CHECKs te
  - Blocked by: none
  - Blocks: T-006

- [ ] **T-006** (complexity: 3) - Generate and hand-edit the structural migration
  - §6.3.2: db:generate; order ADD COLUMN -> UPDATE backfill -> INSERT new key -> ADD CONSTRAINT; quota table in same file. Verify G18 green (AC
  - Blocked by: T-003, T-004, T-005
  - Blocks: T-007, T-012

- [ ] **T-007** (complexity: 3) - Add WhatsappQuotaConsumptionModel with countTrialAttributed, countMonthlyAttributed and attribute insert
  - §6.6: model in packages/db/src/models/whatsapp/, extends BaseModel; attributeInTx with advisory lock and ON CONFLICT DO NOTHING. Integration
  - Blocked by: T-006
  - Blocks: T-014

- [ ] **T-008** (complexity: 2) - Add getCallCountInRange and make getMonthlyCallCount a wrapper
  - §6.4: packages/ai-core/src/usage/reporting/call-count-in-range.ts, InvalidCountRangeError, export in usage/index.ts. Test call-count-in-rang
  - Blocked by: none
  - Blocks: none

- [ ] **T-009** (complexity: 2) - Assert calendar_month in AI quota callers
  - §6.4: evaluateAiQuota throws UnsupportedCountingWindowError for non-calendar_month; same assertion in ai-quota-balance and ai-quota-threshol
  - Blocked by: T-002
  - Blocks: none

- [ ] **T-010** (complexity: 2) - Turn the trial-plan override list into an array per vertical
  - §6.9: TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL, includes(), copy of trialLimitOutsideOverrides. Test plan-publication.validation.test.ts AC-7.
  - Blocked by: T-002
  - Blocks: T-011

- [ ] **T-011** (complexity: 2) - Reject trial_period keys outside the trial plan
  - §6.9: validatePublication rule trialWindowOutsideTrialPlan. Test AC-6 (Premium with trial key rejected).
  - Blocked by: T-010
  - Blocks: none

- [ ] **T-012** (complexity: 3) - Add the trial override constant and data-migration (dual-write)
  - §7: PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS in next-version-entitlements.ts; data-migration via db:seed:make hos-2783-whatsapp-trial-limit usi
  - Blocked by: T-006
  - Blocks: T-022

- [ ] **T-013** (complexity: 3) - Write whatsapp-quota-terms.ts pure logic test-first
  - §6.5: build terms, order (trials by endsAt then WHATSAPP_VERTICALS, then monthly), remaining, total, pick term, period kind/from/to, fallbac
  - Blocked by: T-002
  - Blocks: T-014

- [ ] **T-014** (complexity: 3) - Wire resolveWhatsAppQuota to trial window and consumption ports
  - §6.5/§6.7: resolver builds terms from effective set + findTrial + model counts; warn when trial key present without live trial (AC-13); retu
  - Blocked by: T-007, T-013
  - Blocks: T-015, T-016, T-018

- [ ] **T-015** (complexity: 3) - Attribute each interaction after the reply
  - §6.6: recordUsage returns {id}; attributeInteraction with lock never throws; handler passes gate terms. Test conversation-handler.test.ts AC
  - Blocked by: T-014
  - Blocks: none

- [ ] **T-016** (complexity: 3) - Use the quota period for notices and add trial copy
  - §6.7: gate wasSent over [period.from, period.to); 80% formula over totals; copy.ts trial/mixed texts; cutoff with plans URL of earliest-endi
  - Blocked by: T-014
  - Blocks: T-022

- [ ] **T-017** (complexity: 2) - Add resolveLimitSources in @repo/verticals
  - §6.8: limit-sources.ts sibling of resolveEffectiveLimitBreakdown returning {type, reference, value} per folded source > 0. Test limit-source
  - Blocked by: none
  - Blocks: T-018

- [ ] **T-018** (complexity: 3) - Extend the usage contract and link-status with remaining, period and terms
  - §6.8: WhatsAppUsageSchema fields; getWhatsAppUsageStatus maps terms with sources and plan/add-on names (new catalog model method). Tests wha
  - Blocked by: T-014, T-017
  - Blocks: T-020

- [ ] **T-019** (complexity: 2) - Add i18n keys for the usage panel and the trial key label
  - §6.8: account.aiAssistants.whatsapp.usage.* new keys + verticals labels in es/en/pt; billing.json label for max_whatsapp_interactions_per_tr
  - Blocked by: T-002
  - Blocks: T-020

- [ ] **T-020** (complexity: 3) - Render the per-term breakdown in WhatsAppUsage.tsx
  - §6.8: titles by period.kind, count until date, breakdown via Intl.ListFormat, trial notices with plans link. Test AC-26..AC-29.
  - Blocked by: T-018, T-019
  - Blocks: T-022

- [ ] **T-021** (complexity: 2) - Review places that list limit keys for the new key
  - §12.1 step 9: git grep max_whatsapp_interactions_per_month apps packages; decide per site (billing-limit-error.ts, addon-category.ts, Record
  - Blocked by: T-002
  - Blocks: T-022

- [ ] **T-022** (complexity: 2) - Run repo guards and record the smoke entry
  - §12.1 step 10: G3, G18, commercial values, additive grant, seed dual-write, frozen counts. Staging smoke (§11) is manual and owner-run.
  - Blocked by: T-012, T-016, T-020, T-021
  - Blocks: none

## Suggested Start

Begin with **T-001** (catalog attribute).
