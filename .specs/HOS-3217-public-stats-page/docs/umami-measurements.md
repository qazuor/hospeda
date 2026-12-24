# Umami measurements: assumptions and what the smoke must confirm (HOS-3217 T-1)

**Status: NOT MEASURED.** The implementer could not read the Umami credentials, so no live query was
run. The client (`apps/api/src/lib/umami-site-stats-client.ts`) is written against the documented
Umami v2 API and degrades instead of failing. Each assumption below is verified in the staging
smoke; update this file with the result.

| # | Assumption | Code behaviour if false | Smoke check |
|---|---|---|---|
| 1 | `GET /api/websites/{id}/stats` accepts `path=c./<segment>/` (contains match) | A 4xx or schema mismatch degrades the scope: pageviews only (summed from `metrics?type=path`), no `visitors`, logged once | Query `all` vs `accommodation`; counts differ and the second is smaller |
| 2 | The filter is not silently ignored | A vertical whose pageviews equal the whole site's is treated as unreliable and degraded the same way | Same query as above |
| 3 | Vertical path segments: `alojamientos`, `comer-y-salir`, `experiencias` | A wrong segment yields 0, which looks like a degraded scope | Compare with real URLs |
| 4 | `/presentacion/<vertical>/` does not match `c./alojamientos/` | Their visits would count as the vertical's | Check a day with presentation traffic |
| 5 | Region values arrive as `AR-X` or `X` for Argentina | Non-AR values are published raw; AR values normalise to `AR-X` | `metrics?type=region` output |
| 6 | `metrics?type=referrer` returns domains | Channels are classified in code (search / social / referral); direct = visits minus referred | Compare channel sum to visits |
| 7 | `pageviews` with `unit` day or month returns `{pageviews, sessions}` | `sessions` is read as visitors; bucket labels are normalised and zero-filled in code | Inspect the series |
| 8 | Reads are GET only, no write credential | Enforced by `no-umami-write-credential.guard.test.ts` | n/a |

Decisions taken without measurement (revisit if the smoke disagrees):

- Channels are always derived from `referrer`, never from Umami's `channel` type.
- `topDestinations` exists only for scope `all`.
- `topCategories` for `all` groups by vertical; inside a vertical, by listing `type`. Category
  names are shown humanised from the key (no translation table yet).
- The minimum is compared with the published (rounded) value; `sharePct` uses the exact total.
