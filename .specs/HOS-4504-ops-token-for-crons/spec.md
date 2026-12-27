---
title: Ops token for the admin cron endpoints
linear: HOS-4504
statusSource: linear
created: 2026-12-26
type: feature
areas:
  - api
  - devops
---

# Ops token for the admin cron endpoints

## 1. Summary

`hops cron-list` and `hops cron-trigger` authenticate with a service token
instead of an admin session cookie. The token works on `/api/v1/admin/cron/*`
and nowhere else.

## 2. Problem

The cookie is copied by hand from DevTools and expires with its session, so both
commands start answering 401 until someone refreshes it.

## 3. Goals

- G-1: both commands work with no cookie configured.
- G-2: a leaked token can list and trigger crons, and nothing else.
- G-3: a run started with the token is identifiable in the run history.

## 4. Non-goals

- NG-1: a general bearer-token scheme for the admin API.
- NG-2: running crons in a separate process. Owner decision, 2026-12-26: the
  in-process event listeners would not be wired.
- NG-3: longer admin sessions. Owner decision, 2026-12-26.

## 5. Current baseline

- `apps/api/src/routes/cron-admin/` holds the five routes. All of them require
  admin access plus `SYSTEM_MAINTENANCE_MODE`.
- `authorizationMiddleware` rejects any actor with `_isSystemActor: true`.
- `integrationClientAuth` is the precedent for a machine actor on HTTP: role
  `SYSTEM` with `_isSystemActor: false`.

## 6. Proposed design

- `opsTokenAuth` (`apps/api/src/middlewares/ops-token-auth.ts`) is mounted inside
  the cron router only. The scope comes from where it is mounted, not from a path
  comparison.

| Request | Result |
|---|---|
| Token not configured in the API | Session flow, unchanged |
| No bearer header | Session flow, unchanged |
| Bearer matches | Ops actor replaces the resolved actor |
| Bearer does not match | 401 `UNAUTHORIZED`, plus an audit log entry |

- Both values are hashed with SHA-256 and compared with `timingSafeEqual`.
- The ops actor holds `ACCESS_API_ADMIN` and `SYSTEM_MAINTENANCE_MODE`, and no
  other permission.
- `hops` sends the token first. A GET answered 401 is retried with the cookie when
  one is configured, and later requests of the same run skip the rejected token. A
  POST is never retried, because a job error can also surface as a 401.

## 7. Data model / contracts

- New API variable: `HOSPEDA_OPS_API_TOKEN` (secret, optional, 32 characters or more).
- New `hops` keys: `HOPS_OPS_TOKEN` and `HOPS_STAGING_OPS_TOKEN`.
- No migration. `cron_runs.details.triggeredBy = 'ops-token'` marks the run, and
  `execution_mode` stays `manual`.

## 8. UX / UI behavior

None.

## 9. Acceptance criteria

- AC-1: with the token set, `cron-list` and `cron-trigger` work without a cookie.
- AC-2: the token never acts on an admin route outside `/admin/cron/*`.
- AC-3: a wrong token answers 401 `UNAUTHORIZED`.
- AC-4: with no token configured in the API, a bearer header changes nothing.
- AC-5: a run started with the token carries `details.triggeredBy`.
- AC-6: the staging token is never sent to production, nor the reverse.

## 10. Risks

- R-1: the token crosses Cloudflare, as the cookie does today. Its narrow scope
  bounds the damage of a leak.
- R-2: the VPS `hops` is a compiled binary, so it needs `hops update` after merge.

## 11. Open questions

None. The loopback-only restriction was optional and is left out: `hops` calls the
public URL, and nobody has measured whether the API can tell a loopback request
from a proxied one.

## 12. Implementation notes

Rollout: set the variable in Coolify, redeploy the API with the owner's OK, add the
matching key to the VPS `hops` configuration, then run `hops update`.

## 13. Linear

Canonical tracking:
HOS-4504
