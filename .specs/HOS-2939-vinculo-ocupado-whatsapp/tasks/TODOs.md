# HOS-2939: Número ya vinculado: decirlo claro y pedir revisión a un admin

## Progress: 17/17 tasks (100%)

**Average Complexity:** 2.5/10
**Critical Path:** T-001 -> T-002 -> T-007 -> T-008 -> T-016 -> T-017

### Setup Phase

- [x] **T-001** (complexity: 3) - Add the link review table, revoked_* columns and outbound kinds to the DB schema
  - Blocked by: none
  - Blocks: T-002, T-003

- [x] **T-004** (complexity: 2) - Add the Zod schemas of the link review admin API
  - Blocked by: none
  - Blocks: T-013, T-015

- [x] **T-005** (complexity: 3) - Add the whatsapp.linkReview.manage permission (SUPER_ADMIN only)
  - Blocked by: none
  - Blocks: T-013

### Core Phase

- [x] **T-002** (complexity: 3) - Extend the link, link-code and inbound models
  - Blocked by: T-001
  - Blocks: T-007, T-009, T-010

- [x] **T-003** (complexity: 3) - Add WhatsappLinkReviewRequestModel
  - Blocked by: T-001
  - Blocks: T-007, T-009, T-010

- [x] **T-006** (complexity: 1) - Split the conflict copy and add the review texts
  - Blocked by: none
  - Blocks: T-007, T-009

- [x] **T-007** (complexity: 3) - Implement requestLinkReview and the conflict context store
  - Blocked by: T-002, T-003, T-006
  - Blocks: T-008

- [x] **T-008** (complexity: 3) - Wire the linking port: per-conflict copy, review button, tap branch and deferred notice
  - Blocked by: T-007
  - Blocks: T-016

- [x] **T-009** (complexity: 3) - Implement resolveLinkReview (revoke / reject) with notices
  - Blocked by: T-002, T-003, T-006
  - Blocks: T-013, T-016

- [x] **T-010** (complexity: 2) - Record user unlinks and supersede open requests
  - Blocked by: T-002, T-003
  - Blocks: none

- [x] **T-011** (complexity: 3) - Add the two WhatsApp link review notification types and templates
  - Blocked by: none
  - Blocks: T-012

### Integration Phase

- [x] **T-012** (complexity: 2) - Add the api email senders for the link review
  - Blocked by: T-011
  - Blocks: T-013

- [x] **T-013** (complexity: 3) - Add the admin link review routes and audit event
  - Blocked by: T-004, T-005, T-009, T-012
  - Blocks: T-015, T-017

- [x] **T-014** (complexity: 2) - Add the admin i18n texts
  - Blocked by: none
  - Blocks: T-015

- [x] **T-015** (complexity: 3) - Build the admin link review screen
  - Blocked by: T-004, T-013, T-014
  - Blocks: T-017

### Testing Phase

- [x] **T-016** (complexity: 2) - Integration test against a real database
  - Blocked by: T-008, T-009
  - Blocks: T-017

### Docs Phase

- [x] **T-017** (complexity: 2) - Docs, guards and PR
  - Blocked by: T-013, T-015, T-016
  - Blocks: none

## Suggested Start

Begin with **T-001** (DB schema) - unblocks T-002, T-003.
