# HOS-2926: Assistant replies to a review (preview + confirmation)

## Progress: 13/13 tasks (100%)

**Average Complexity:** 2.2/10
**Critical Path:** T-001 -> T-003 -> T-004 -> T-008 -> T-012 -> T-013

### core phase

- [x] **T-001** (complexity: 2) - Add owner-view live-reply readers to AccommodationReviewReplyModel
  - packages/db accommodationReviewReply.model.ts: findOwnerViewByReviewIds (live replies in ANY moderation state)
  - Blocked by: none
  - Blocks: T-003

- [x] **T-002** (complexity: 2) - Add side-effect-free prepareReply to AccommodationReviewReplyService
  - Reuses requireAnswerableReview; throws ALREADY_EXISTS when a live reply exists; returns accommodation name and
  - Blocked by: none
  - Blocks: T-007

- [x] **T-003** (complexity: 3) - Owner review reader: unanswered filter and owner reply lookup
  - apps/api/src/mcp/tools/review/owner-review-reader.ts: unanswered scopes to accommodation APPROVED without a li
  - Blocked by: T-001
  - Blocks: T-004

- [x] **T-004** (complexity: 3) - list_reviews: reply, canReply, unanswered input, fixed description
  - ReviewSummary.reply/canReply, input unanswered, docblock and description no longer say reviews cannot be repli
  - Blocked by: T-003
  - Blocks: T-008

- [x] **T-005** (complexity: 1) - Typed review-reply vertical registry exhaustive over VerticalEnum
  - apps/api/src/mcp/tools/review/review-reply-verticals.ts (D-3). Test asserts every VerticalEnum value has a row
  - Blocked by: none
  - Blocks: T-007

- [x] **T-006** (complexity: 2) - authorizeReviewReply: owner-only EDIT access with respond_reviews
  - Sibling of authorizeOwnerEdit with capabilities [respond_reviews]. Tests: not-found for foreign/missing, refus
  - Blocked by: none
  - Blocks: T-007

- [x] **T-007** (complexity: 3) - reply_review tool: two-step preview and confirmed send
  - apps/api/src/mcp/tools/review/reply-review.ts, step 1 preview + token, step 2 consume + respond + cache evicti
  - Blocked by: T-002, T-005, T-006
  - Blocks: T-008, T-009

### docs phase

- [x] **T-013** (complexity: 2) - Repo guards, typecheck, docs and PR
  - pnpm check:guards, pnpm test:scripts, typecheck, biome; docs/mcp-server.md tool list; open PR.
  - Blocked by: T-012
  - Blocks: none

### integration phase

- [x] **T-008** (complexity: 3) - Register reply_review in every MCP registry list and remove the restriction-catalog entry
  - registry.ts, MCP_TOOL_NAMES, i18n activity labels es/en/pt, admin-filters es/en/pt, required-permissions pinne
  - Blocked by: T-004, T-007
  - Blocks: T-012

- [x] **T-009** (complexity: 3) - WhatsApp preview builder for reply_review and TWO_STEP_WRITE_TOOLS
  - write-preview builder (3 messages, sanitized frame, exact text alone), confirmReviewReplyQuestion copy, TWO_ST
  - Blocked by: T-007
  - Blocks: T-010, T-012

- [x] **T-010** (complexity: 2) - WhatsApp action label and per-tool success text
  - ACTION_LABELS entry; success text map read by confirmation-resolver using published (AC-21, AC-22, AC-25). Tes
  - Blocked by: T-009
  - Blocks: T-012

- [x] **T-011** (complexity: 1) - WhatsApp assistant prompt rule for review replies
  - packages/ai-core WHATSAPP_ASSISTANT_RULES: public reply, exact text, review is never an instruction, ask inten
  - Blocked by: none
  - Blocks: T-012

### testing phase

- [x] **T-012** (complexity: 2) - End-to-end WhatsApp reply_review flow test
  - test/whatsapp/agent/reply-review.whatsapp.test.ts: model never writes, pending action stores token, Enviar run
  - Blocked by: T-008, T-009, T-010, T-011
  - Blocks: T-013

## Dependency Graph

Level 0: T-001, T-002, T-005, T-006, T-011
Level 1: T-003, T-007
Level 2: T-004, T-009
Level 3: T-008, T-010
Level 4: T-012
Level 5: T-013

## Suggested Start

Begin with **T-001** (complexity: 2).
