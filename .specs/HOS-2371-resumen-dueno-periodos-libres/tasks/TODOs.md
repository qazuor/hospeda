# HOS-2371: Owner summary accepts free periods

## Progress: 8/8 tasks (100%)

- [x] **T-001** (complexity: 3) - Share ENTITY_VIEWS_RETENTION_DAYS=120 between purge cron and EntityViewService
  - Blocked by:
- [x] **T-002** (complexity: 3) - Add EntityViewModel.getStatsForEntitiesInRange
  - Blocked by:
- [x] **T-003** (complexity: 3) - Add EntityViewService.getStatsForOwnListingsInRange
  - Blocked by: T-001, T-002
- [x] **T-004** (complexity: 3) - Owner summary range resolver
  - Blocked by: T-001
- [x] **T-005** (complexity: 2) - Reviews reader accepts until
  - Blocked by:
- [x] **T-006** (complexity: 3) - Tool schema, types and description
  - Blocked by: T-004
- [x] **T-007** (complexity: 3) - Wire range into metrics and handler
  - Blocked by: T-003, T-004, T-005, T-006
- [x] **T-008** (complexity: 2) - Docs, typecheck, guards
  - Blocked by: T-007
