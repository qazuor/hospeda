# HOS-2184: Hospeda MCP server

## Progress: 38/39 tasks (97%)

**Average Complexity:** 2.4/10
**Open:** T-037 (ChatGPT directory submission, owner-driven). The staging smoke of phase A is tracked on the Linear issue.

---

### setup phase

- [x] **T-001** (complexity: 1) - Resolve OQ-2: how Better Auth tables are named and mapped in packages/db
  - Blocked by: none
- [x] **T-002** (complexity: 3) - Upgrade better-auth and @better-auth/expo to 1.7.25 (exact)
  - Blocked by: none
- [x] **T-003** (complexity: 2) - Register MCP env vars
  - Blocked by: none

### core phase

- [x] **T-004** (complexity: 3) - Register jwt(), oauthProvider() and cimd plugins in Better Auth
  - Blocked by: T-002, T-003
- [x] **T-005** (complexity: 3) - Drizzle schema + migration for OAuth provider tables
  - Blocked by: T-001, T-004
- [x] **T-006** (complexity: 2) - Mount OAuth/OIDC well-known endpoints at the API root behind the flag
  - Blocked by: T-004
- [x] **T-007** (complexity: 2) - Extract actor building into a reusable function
  - Blocked by: none
- [x] **T-008** (complexity: 3) - MCP bearer-token middleware
  - Blocked by: T-004, T-007
- [x] **T-009** (complexity: 2) - Per-token MCP rate limiter
  - Blocked by: T-003, T-008
- [x] **T-010** (complexity: 3) - Resolve OQ-3 and mount the /mcp Streamable HTTP endpoint
  - Blocked by: T-008
- [x] **T-011** (complexity: 3) - Resolve OQ-4 and implement write-tool audit
  - Blocked by: T-001
- [x] **T-012** (complexity: 3) - Tool layer framework
  - Blocked by: T-010
- [x] **T-013** (complexity: 2) - Tool list_my_listings
  - Blocked by: T-012
- [x] **T-014** (complexity: 3) - Tool get_listing
  - Blocked by: T-012
- [x] **T-015** (complexity: 1) - Resolve OQ-1: where owners edit accommodation amenities/features
  - Blocked by: none
- [x] **T-016** (complexity: 3) - Tool update_listing_basic for venue and experience
  - Blocked by: T-014
- [x] **T-017** (complexity: 3) - Tool update_listing_basic for accommodation
  - Blocked by: T-014, T-015
- [x] **T-018** (complexity: 2) - Tool set_listing_publication
  - Blocked by: T-012
- [x] **T-019** (complexity: 2) - Extract accommodation-conversation ownership into a service helper
  - Blocked by: none
- [x] **T-020** (complexity: 2) - Tool list_inquiries
  - Blocked by: T-012
- [x] **T-021** (complexity: 2) - Tool get_inquiry
  - Blocked by: T-012, T-019
- [x] **T-022** (complexity: 2) - reply_inquiry confirmation-token store
  - Blocked by: T-003
- [x] **T-023** (complexity: 3) - Tool reply_inquiry (two-step, literal text)
  - Blocked by: T-019, T-022
- [x] **T-024** (complexity: 3) - Tool get_listing_stats: views and reviews (all verticals)
  - Blocked by: T-012
- [x] **T-025** (complexity: 2) - get_listing_stats: accommodation extras
  - Blocked by: T-024
- [x] **T-038** (complexity: 2) - Tool list_amenities_and_features (catalog for update_listing_basic)
  - Blocked by: T-012

### integration phase

- [x] **T-026** (complexity: 3) - Protected endpoints: list and revoke connected AI clients
  - Blocked by: T-005
- [x] **T-027** (complexity: 3) - Web OAuth consent page (client island)
  - Blocked by: T-004
- [x] **T-028** (complexity: 3) - Web panel 'Asistentes de IA' (client island)
  - Blocked by: T-026

### testing phase

- [x] **T-029** (complexity: 3) - Integration test: OAuth + MCP end to end
  - Blocked by: T-006, T-013, T-026
- [x] **T-030** (complexity: 2) - Cross-user not-found sweep across all tools
  - Blocked by: T-013, T-014, T-016, T-017, T-018, T-020, T-021, T-023, T-025
- [x] **T-031** (complexity: 2) - Auth regression after plugins (AC-13)
  - Blocked by: T-005, T-029

### docs phase

- [x] **T-032** (complexity: 2) - Docs and Linear bookkeeping
  - Blocked by: T-029

### phase-b phase

- [x] **T-035** (complexity: 2) - [Phase B] Plan status (informational) in get_listing_stats and list_my_listings
  - Blocked by: none
- [~] **T-037** (complexity: 2) - [Phase B] ChatGPT directory submission + privacy-policy AI section
  - Blocked by: T-040
- [x] **T-039** (complexity: 3) - [Phase B] Catalog key ai_assistant_access granted by every plan
  - Blocked by: none
- [x] **T-040** (complexity: 3) - [Phase B] ai_assistant_access gate per tool call
  - Blocked by: T-039
- [x] **T-041** (complexity: 2) - [Phase B] Panel shows when the plan does not include the assistant
  - Blocked by: T-040
- [x] **T-042** (complexity: 3) - [Phase B] tools/list filtered by the actor permissions
  - Blocked by: none
