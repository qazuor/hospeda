# HOS-2185: Hospeda WhatsApp assistant

## Progress: 31/62 tasks (50%)

**Average Complexity:** 2.4/10 (all tasks ≤ 3)
**Critical Path:** T-008 -> T-012 -> T-014 -> T-016 -> T-033 -> T-034 -> T-035 -> T-036 -> T-047 -> T-048 -> T-057 -> T-058 -> T-059 (13 steps)
**Parallel Tracks:** 6 tracks identified
**Blocked externally:** T-051, T-052 (HOS-2783 per-key counting window). Nothing else depends on them.

Tracks:

- A. ai-core tool calling: T-001 -> T-002/T-003 -> T-004, T-005 -> T-006 -> T-007
- B. Data + channel: T-008 -> T-011/T-012/T-013 -> T-014 -> T-015/T-016 -> T-020/T-021 -> T-022..T-027
- C. Linking: T-019 -> T-028 -> T-029, T-030
- D. Agent + confirmations: T-031 -> T-032, T-033 -> T-034 -> T-035 -> T-036, T-037, T-038 -> T-047 -> T-048
- E. Catalog + gate: T-039 -> T-040 -> T-041/T-042, T-043, T-044 -> T-045 -> T-046, T-049, T-050
- F. Panel: T-053, T-054 -> T-055 -> T-056

Owner decisions pending (marked in the tasks, not decided): T-030 (assistant display number for wa.me), T-041 (Premium monthly limit value; pilot cohort), T-042 (add-on price vs NOT NULL addon_product.price; add-on limit value), T-051 (does the trial plan grant whatsapp_assistant_access).

---

### Setup Phase

- [x] **T-008** (complexity: 1) - Resolve OQ-1, OQ-3 and OQ-6 (storage and durability choices)
  - Spec §11, implementer questions (not owner decisions). No code, no tests. Record the decision in thi...
  - Blocked by: none
  - Blocks: T-011, T-012, T-013

- [x] **T-009** (complexity: 2) - Register the six HOSPEDA_WHATSAPP_* env vars
  - Spec §7 env vars, root CLAUDE.md 'Adding a new environment variable'. Follow the precedent of `HOSPE...
  - Blocked by: none
  - Blocks: T-020, T-022, T-058

- [x] **T-010** (complexity: 2) - Append whatsapp_assistant and whatsapp_assistant_step to AiFeatureSchema
  - Spec §6.2 / §6.7: steps are metered under `whatsapp_assistant_step`, interactions under `whatsapp_as...
  - Blocked by: none
  - Blocks: T-037, T-038, T-044, T-050

### Core Phase

- [x] **T-001** (complexity: 2) - Define the SDK-free tool-calling contract on AiProvider
  - Spec §6.2, R-1, AC-13. Additive change only: no existing capability changes.  Files: - packages/ai-c...
  - Blocked by: none
  - Blocks: T-002, T-003, T-005, T-034

- [x] **T-002** (complexity: 2) - Add scripted tool calls to the stub provider
  - Spec §6.2 ('The stub provider supports scripted tool calls'), AC-13. The agent must be testable with...
  - Blocked by: T-001
  - Blocks: T-005

- [x] **T-003** (complexity: 3) - Map the tool contract to the Vercel AI SDK in the Anthropic adapter
  - Spec §6.2. ai-core uses `ai@^6`: in v5+ `maxSteps` was replaced by `stopWhen: stepCountIs(n)` and to...
  - Blocked by: T-001
  - Blocks: T-004

- [x] **T-004** (complexity: 2) - Implement runAgent in the OpenAI adapter
  - Spec §6.2. Same mapping as T-003, reusing `toSdkTools`/`fromSdkSteps` from adapter-mappers.ts.  File...
  - Blocked by: T-003
  - Blocks: none

- [x] **T-005** (complexity: 3) - Create the run-agent capability
  - Spec §6.2 (capability `run-agent`, name tentative), R-5, AC-13.  Files: - packages/ai-core/src/capab...
  - Blocked by: T-001, T-002
  - Blocks: T-006

- [ ] **T-006** (complexity: 3) - Record usage and enforce cost ceilings per agent step
  - Spec §6.2 ('Every model step records usage, feature whatsapp_assistant_step; cost ceilings apply per...
  - Blocked by: T-005
  - Blocks: T-007

- [ ] **T-007** (complexity: 2) - Expose runAgent through AiService and the package index
  - Spec §6.2: callers (apps/api) must go through ai-core, never the `ai` SDK directly.  Files: - packag...
  - Blocked by: T-006
  - Blocks: T-047

- [x] **T-011** (complexity: 2) - Create Drizzle schemas for whatsapp_inbound_message and whatsapp_outbound_message
  - Spec §6.3, §6.7, §7. Singular table names.  Files: - packages/db/src/schemas/whatsapp/whatsapp-inbou...
  - Blocked by: T-008
  - Blocks: T-014

- [x] **T-012** (complexity: 3) - Create Drizzle schemas for whatsapp_link, whatsapp_link_code and whatsapp_pending_action
  - Spec §6.4, §6.6, §7, AC-5.  Files: - packages/db/src/schemas/whatsapp/whatsapp-link.dbschema.ts: `id...
  - Blocked by: T-008
  - Blocks: T-014

- [x] **T-013** (complexity: 2) - Add tool-call storage for agent messages (OQ-1)
  - Spec §6.5 ('Tool calls are stored alongside'), OQ-1. Implement the T-008 decision.  Files (one of): ...
  - Blocked by: T-008
  - Blocks: T-014, T-038

- [x] **T-014** (complexity: 2) - Generate the structural migration with pnpm db:generate
  - Root CLAUDE.md, migrations carril 1. Merge `origin/staging` into the branch FIRST so the migration p...
  - Blocked by: T-011, T-012, T-013
  - Blocks: T-015, T-016, T-040

- [x] **T-015** (complexity: 3) - Create models for inbound and outbound WhatsApp messages
  - Root CLAUDE.md: DB access through models extending `BaseModel`. Pattern reference: packages/db/src/m...
  - Blocked by: T-014
  - Blocks: T-021, T-023, T-024, T-027, T-050

- [x] **T-016** (complexity: 3) - Create models for links, link codes and pending actions
  - Spec §6.4, §6.6, AC-5, AC-8.  Files: - packages/db/src/models/whatsapp/whatsapp-link.model.ts: `find...
  - Blocked by: T-014
  - Blocks: T-027, T-028, T-033

- [x] **T-017** (complexity: 2) - Implement X-Hub-Signature-256 verification
  - Spec §6.3 step 1, G-4, AC-2. Precedent: apps/api/src/routes/webhooks/mercadopago-signature.ts and br...
  - Blocked by: none
  - Blocks: T-022

- [x] **T-018** (complexity: 2) - Create Zod schemas for the WhatsApp webhook payload
  - Spec §6.3, NG-4. Source of truth in @repo/schemas.  Files: - packages/schemas/src/entities/whatsapp/...
  - Blocked by: none
  - Blocks: T-023

- [x] **T-019** (complexity: 2) - Implement Argentine phone normalization for WhatsApp numbers
  - Known fact: Meta delivered to `54 + area + 15 + number` while the owner entered `+54 9 …`; the inbou...
  - Blocked by: none
  - Blocks: T-021, T-028

- [x] **T-020** (complexity: 3) - Create the Cloud API client (send text, reply buttons, mark as read)
  - Spec §6.8. Native `fetch` only (dependency policy). Graph API version from `HOSPEDA_WHATSAPP_GRAPH_A...
  - Blocked by: T-009
  - Blocks: T-021

- [x] **T-021** (complexity: 3) - Implement the outbound sender (record, split, pace)
  - Spec §6.7 (record each outbound message), §6.8 (pair limit, split), AC-12.  Files: - apps/api/src/wh...
  - Blocked by: T-020, T-015, T-019
  - Blocks: T-024, T-036, T-046

- [x] **T-028** (complexity: 3) - Implement the link-code service (issue, match, bind)
  - Spec §6.4 steps 1-4 and 6, G-3, AC-5.  Files: - apps/api/src/whatsapp/linking/link-service.ts (new):...
  - Blocked by: T-016, T-019
  - Blocks: T-029, T-030

- [x] **T-031** (complexity: 2) - Add the 'whatsapp' member to ToolChannel
  - Spec §6.5 ('new ToolChannel member whatsapp, the type is closed and expects it').  Files: - apps/api...
  - Blocked by: none
  - Blocks: T-032, T-034

- [x] **T-032** (complexity: 3) - Resolve OQ-5: run reply_inquiry from the WhatsApp channel
  - Spec OQ-5, §6.6, G-2, AC-9. `apps/api/src/mcp/tools/inquiry/reply-inquiry.ts` binds its single-use t...
  - Blocked by: T-031
  - Blocks: T-035

- [x] **T-033** (complexity: 2) - Create the pending-action store
  - Spec §6.6 (pending action with 10-minute TTL, bound to the user), OQ-3 default Postgres.  Files: - a...
  - Blocked by: T-016
  - Blocks: T-034

- [ ] **T-034** (complexity: 3) - Adapt the HOS-2184 tool registry to ai-core tool definitions
  - Spec §6.5 (tool calls go through runTool/executeTool), §6.6 (write tools never executed from a model...
  - Blocked by: T-001, T-031, T-033
  - Blocks: T-035, T-047

- [ ] **T-035** (complexity: 3) - Build write previews and send the confirmation buttons
  - Spec §6.6, §8 (listing name in every write preview), G-2, AC-8, AC-9.  Files: - apps/api/src/whatsap...
  - Blocked by: T-034, T-032
  - Blocks: T-036

- [ ] **T-036** (complexity: 3) - Resolve Enviar/Cancelar button replies without the model
  - Spec §6.5 step 5, §6.6, AC-8, AC-9.  Files: - apps/api/src/whatsapp/agent/confirmation-resolver.ts (...
  - Blocked by: T-035, T-021
  - Blocks: T-047

- [ ] **T-037** (complexity: 2) - Add the WhatsApp assistant system prompt default
  - Spec §6.5 system prompt, G-7, AC-11, R-3. Prompts live in `ai_prompt_versions` read through packages...
  - Blocked by: T-010
  - Blocks: T-047

- [ ] **T-038** (complexity: 3) - Implement the rolling conversation history store
  - Spec §6.5 History: reuse `ai_conversations` / `ai_messages` with `feature = 'whatsapp_assistant'`, o...
  - Blocked by: T-013, T-010
  - Blocks: T-047

- [x] **T-039** (complexity: 2) - Add the whatsapp_assistant_access and max_whatsapp_interactions_per_month catalog keys
  - Spec §7 catalog, §6.7, AC-16. Keys live in code (packages/schemas/src/catalog/), values are DB rows....
  - Blocked by: none
  - Blocks: T-040, T-043, T-044

- [x] **T-040** (complexity: 2) - Generate the catalog SQL migration for the new keys (G18)
  - Spec §7 ('Generated SQL (G18)'), AC-16. Precedent: packages/db/src/migrations/0252_hos2184_ai_assist...
  - Blocked by: T-039, T-014
  - Blocks: T-041, T-042, T-051

- [ ] **T-041** (complexity: 3) - Grant the key and monthly limit to Premium plans (seed dual-write)
  - Spec §7 ('key on Premium of the three verticals'), AC-14. Precedent: `PRODUCTION_PLAN_AI_ASSISTANT_A...
  - Blocked by: T-040
  - Blocks: T-058

- [ ] **T-042** (complexity: 3) - Add the WhatsApp assistant add-on to the commercial catalog
  - Spec §7 ('one add-on, scope USER, compatible with the three verticals, granting the key and the limi...
  - Blocked by: T-040
  - Blocks: T-058

- [x] **T-044** (complexity: 1) - Map whatsapp_assistant in the AI quota catalog
  - Spec §6.7. File: apps/api/src/utils/listing-access/ai-quota-catalog.ts: `AI_ENTITLEMENT_KEY_BY_FEATU...
  - Blocked by: T-039, T-010
  - Blocks: T-045

- [ ] **T-045** (complexity: 3) - Implement the cross-vertical WhatsApp quota resolver
  - Owner decision 2026-12-05 (spec §6.7 cross-vertical rule): the person's limit = SUM of the resolved ...
  - Blocked by: T-044
  - Blocks: T-046, T-049, T-052

- [ ] **T-046** (complexity: 3) - Create the WhatsApp access gate with not-in-plan, 80% and cut-off notices
  - Spec §6.5 steps 3-4, §6.7, §8, AC-14, AC-15. Separate from apps/api/src/lib/mcp/ai-assistant-gate.ts...
  - Blocked by: T-045, T-021
  - Blocks: T-047

- [ ] **T-051** (complexity: 3) - Add max_whatsapp_interactions_per_trial with the trial_period window (blocked by HOS-2783) **[BLOCKED: HOS-2783]**
  - BLOCKED EXTERNALLY BY HOS-2783 (per-key counting window: calendar_month / anchored_month / trial_per...
  - Blocked by: T-040
  - Blocks: T-052

- [ ] **T-052** (complexity: 3) - Count the trial limit over the trial period in the resolver (blocked by HOS-2783) **[BLOCKED: HOS-2783]**
  - BLOCKED EXTERNALLY BY HOS-2783. Nothing else depends on this task.  When unblocked: - apps/api/src/w...
  - Blocked by: T-051, T-045
  - Blocks: none

### Integration Phase

- [x] **T-022** (complexity: 2) - Add the webhook route: GET handshake, signature gate and mount
  - Spec §6.3, AC-1, AC-2.  Files: - apps/api/src/routes/webhooks/whatsapp.ts (new): `GET /` verifies `h...
  - Blocked by: T-009, T-017
  - Blocks: T-023

- [x] **T-023** (complexity: 3) - Ingest inbound messages and status callbacks idempotently
  - Spec §6.3 steps 2-3, status callbacks; AC-1, AC-3, AC-12.  Files: - apps/api/src/routes/webhooks/wha...
  - Blocked by: T-022, T-018, T-015
  - Blocks: T-025

- [ ] **T-024** (complexity: 3) - Create the inbound processor (claim, dispatch, finish)
  - Spec §6.3 step 4, §6.5, NG-4, R-6.  Files: - apps/api/src/whatsapp/processing/inbound-processor.ts (...
  - Blocked by: T-015, T-021
  - Blocks: T-025, T-026, T-029

- [ ] **T-025** (complexity: 2) - Process new rows fire-and-forget after the webhook responds
  - Spec §6.3 step 4, AC-4 (200 before the model is called).  Files: - apps/api/src/routes/webhooks/what...
  - Blocked by: T-023, T-024
  - Blocks: T-057

- [ ] **T-026** (complexity: 3) - Add the whatsapp-inbound-recovery cron
  - Spec §6.3 recovery cron, AC-4, R-6. Root CLAUDE.md: jobs are named after their job; manifest is auth...
  - Blocked by: T-024
  - Blocks: T-057

- [x] **T-027** (complexity: 2) - Add the whatsapp-message-retention cron (30 days)
  - Spec §6.3 ('Rows retained for 30 days … a retention job prunes'), R-8 (keep ≥ 7 days). Precedent: ap...
  - Blocked by: T-015, T-016
  - Blocks: none

- [ ] **T-029** (complexity: 3) - Handle linking messages and unlinked numbers in the processor
  - Spec §6.4 steps 3 and 5, AC-5, AC-6.  Files: - apps/api/src/whatsapp/linking/linking-port.ts (new): ...
  - Blocked by: T-024, T-028
  - Blocks: T-048

- [ ] **T-030** (complexity: 3) - Add protected endpoints: create link code, link status, unlink
  - Spec §7 protected endpoints, §6.4 steps 1-2 and 5. Error contract: apps/api/docs/error-contract.md (...
  - Blocked by: T-028
  - Blocks: T-049, T-054, T-060

- [x] **T-043** (complexity: 2) - Add billing labels for the new keys (es/en/pt) and the add-on category
  - Every catalog key shown in plan/add-on UIs needs a label. Precedent: `ai_assistant_access` at packag...
  - Blocked by: T-039
  - Blocks: T-058

- [ ] **T-047** (complexity: 3) - Implement the conversation handler (gate → confirm or agent → reply → meter)
  - Spec §6.5 steps 2-6, §6.7 counting, G-1, AC-7, AC-10, AC-11, AC-12.  Files: - apps/api/src/whatsapp/...
  - Blocked by: T-007, T-034, T-036, T-037, T-038, T-046
  - Blocks: T-048

- [ ] **T-048** (complexity: 2) - Wire the conversation handler into the inbound processor
  - Spec §6.5 step 1 (flag off → ignore, no reply) and the composition root.  Files: - apps/api/src/what...
  - Blocked by: T-047, T-029
  - Blocks: T-057, T-060

- [ ] **T-049** (complexity: 2) - Return usage this month (n / limit) from the link status endpoint
  - Spec §8 ('usage this month (n / limit), add-on link for Básico/Pro').  Files: - apps/api/src/routes/...
  - Blocked by: T-030, T-045
  - Blocks: T-056

- [ ] **T-050** (complexity: 3) - Add the staff pilot cost report (LLM + Meta per person)
  - Spec §6.7 Meta cost ('Report available to staff for the pilot'), G-6, OQ-4. Assumption (implementer)...
  - Blocked by: T-015, T-010
  - Blocks: none

- [x] **T-053** (complexity: 2) - Add panel i18n keys for the WhatsApp assistant section (es/en/pt)
  - Spec §8 panel UX. Web: i18n for all user-facing text.  Files: - packages/i18n/src/locales/{es,en,pt}...
  - Blocked by: none
  - Blocks: T-055

- [ ] **T-054** (complexity: 2) - Add web API client functions for the link endpoints
  - Web uses only /protected/ endpoints. Precedent: apps/web/src/lib/api/endpoints-protected-ai-usage.ts...
  - Blocked by: T-030
  - Blocks: T-055

- [ ] **T-055** (complexity: 3) - Build the WhatsApp linking island (vincular, code, countdown, desvincular)
  - Spec §6.4 steps 1-2 and 5, §8. Client island so `src/pages` stays session-blind (apps/web/test/pages...
  - Blocked by: T-054, T-053
  - Blocks: T-056

- [ ] **T-056** (complexity: 2) - Show usage and add-on link, and mount the section in AiAssistantsTabs
  - Spec §8 (usage n / limit, add-on link for Básico/Pro).  Files: - apps/web/src/components/account/Wha...
  - Blocked by: T-055, T-049
  - Blocks: T-058, T-061

### Testing Phase

- [ ] **T-057** (complexity: 3) - Write the end-to-end WhatsApp flow integration test
  - Cross-cutting AC-1..AC-12 against a real test DB, stub provider and a fake Graph API (fetch mock).  ...
  - Blocked by: T-048, T-025, T-026
  - Blocks: T-058

- [ ] **T-058** (complexity: 1) - Run repo guards and registry checks before the PR
  - AC-16 and root CLAUDE.md Guards. Merge `origin/staging` first.  Run and record results in the PR bod...
  - Blocked by: T-009, T-041, T-042, T-043, T-056, T-057
  - Blocks: T-059, T-062

- [ ] **T-059** (complexity: 2) - Run the billing staging smoke and the Meta staging smoke (manual, owner)
  - MANUAL, owner-executed. Owner decision 1 (2026-12-05): the catalog part touches billing → the STAGIN...
  - Blocked by: T-058
  - Blocks: none

### Docs Phase

- [ ] **T-060** (complexity: 2) - Document the WhatsApp assistant (architecture, runbook, routes, crons)
  - Files: - apps/api/docs/whatsapp-assistant.md (new): architecture (webhook → inbound table → processo...
  - Blocked by: T-048, T-030
  - Blocks: none

- [ ] **T-061** (complexity: 2) - Update the 'ai-assistants' help article and its lock
  - packages/help has an `ai-assistants` entry anchored to `entitlement:ai_assistant_access`, `page:mi-c...
  - Blocked by: T-056
  - Blocks: none

### Cleanup Phase

- [ ] **T-062** (complexity: 1) - Final cleanup pass
  - - Every new file ≤ 500 lines (split apps/api/src/whatsapp/* modules if needed); JSDoc on all exports...
  - Blocked by: T-058
  - Blocks: none

---

## Dependency Graph

Level 0: T-001, T-008, T-009, T-010, T-017, T-018, T-019, T-031, T-039, T-053
Level 1: T-002, T-003, T-011, T-012, T-013, T-020, T-022, T-032, T-037, T-043, T-044
Level 2: T-004, T-005, T-014, T-038, T-045
Level 3: T-006, T-015, T-016, T-040
Level 4: T-007, T-021, T-023, T-027, T-028, T-033, T-041, T-042, T-050, T-051
Level 5: T-024, T-030, T-034, T-046, T-052
Level 6: T-025, T-026, T-029, T-035, T-049, T-054
Level 7: T-036, T-055
Level 8: T-047, T-056
Level 9: T-048, T-061
Level 10: T-057, T-060
Level 11: T-058
Level 12: T-059, T-062

## Suggested Start

Begin with **T-001** (complexity: 2) - the ai-core tool contract, the main risk of the spec (R-1); it has no dependencies and unblocks T-002, T-003, T-034. Run **T-008** (complexity: 1, no dependencies) alongside: it opens the critical path (OQ-1/OQ-3/OQ-6 decisions before the schemas).
