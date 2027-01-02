# Route Architecture Guide

Developer reference for the three-tier route architecture used throughout the Hospeda API.

> **What a route answers when it refuses**: see
> [`error-contract.md`](./error-contract.md). It fixes the ORDER the checks run in
> (auth → permission → input shape → existence/ownership → business rules) and
> which status and `error.code` each refusal carries — including why a resource
> owned by somebody else answers 404 rather than 403. Static guards enforce it,
> and `createProtectedRoute` refuses to boot a route that leaves it.

---

## Three-Tier URL Convention

All entity routes are split across three URL prefixes. Each tier enforces its own authorization at the middleware level.

| Tier | URL Prefix | Auth | Purpose |
|------|-----------|------|---------|
| Public | `/api/v1/public/<entity>` | None | Read-only, published content only |
| Protected | `/api/v1/protected/<entity>` | User session required | CRUD on own resources |
| Admin | `/api/v1/admin/<entity>` | Admin-access permission + `PermissionEnum` | Full CRUD, all resources |

Owner addon routes use the protected tier: `GET /api/v1/protected/billing/addons/instances` lists the actor's live recurring instances (optionally filtered by `listingId`), and `POST /api/v1/protected/billing/addons/instances/{instanceId}/withdrawal` cancels one owned instance. `GET /api/v1/protected/billing/addons/redundant` lists the actor's live packs that no longer help them (HOS-3205), each with `PLAN_COVERS` or `RUBRO_UNUSED`; it only reads, and the owner cancels through the withdrawal route. None of these routes declares a separate permission; ownership is enforced by the read predicate and the A5 service.

### How Authorization Is Enforced

Authorization is applied per-route via the factory functions. Each factory injects a pre-configured middleware into the route's middleware chain before the handler executes.

- `publicAuthMiddleware()` - passes all requests through (guests allowed)
- `protectedAuthMiddleware(permissions?)` - rejects unauthenticated actors with 401; optionally checks all listed permissions (403 on failure)
- `adminAuthMiddleware(permissions?)` - rejects guests (401), then rejects actors without admin access (403), then optionally checks all listed permissions (403 on failure)

Admin access is granted solely by permission, never by role: the actor must hold `PermissionEnum.ACCESS_PANEL_ADMIN` or `PermissionEnum.ACCESS_API_ADMIN` (`hasAdminAccess` in `apps/api/src/middlewares/authorization.ts`). `RoleEnum.SUPER_ADMIN` grants access indirectly, only because its role→permission mapping includes those permissions — the middleware never inspects `actor.roles` directly.

### Which session a request reads (HOS-2766)

The API runs two Better Auth instances over the same tables, one per app, and
each request reads exactly one of their sessions. Full model:
[`docs/guides/auth-architecture.md`](../../../docs/guides/auth-architecture.md).

**Better Auth's own endpoints are routed by mount** (`routes/index.ts`, through
`createBetterAuthRouter({ surface })` in `routes/auth/handler.ts`):

| Mount | Instance | Consumer | Cookie prefix |
|-------|----------|----------|---------------|
| `/api/auth/*` (`WEB_AUTH_BASE_PATH`) | web | Web app, mobile, MCP OAuth (issuer unchanged) | `better-auth` / `hospeda-staging` |
| `/api/admin-auth/*` (`ADMIN_AUTH_BASE_PATH`) | admin | Admin panel only | `hospeda-admin` / `hospeda-staging-admin` |

The admin mount exposes only `/sign-in/email`, `/sign-out`, `/get-session`,
`/ok` and `/error` (plus the `admin()` plugin routes, which answer 403); every
other Better Auth path answers 404 (`ADMIN_AUTH_DISABLED_PATHS`,
`lib/auth-admin.ts`). Both mounts share the lockout and rate-limit wiring of
`routes/auth/handler.ts`. Never hand-write either base path in `apps/api/src`:
use the `@repo/config` constants. `pnpm check:auth-base-path-literals` fails CI
on a literal `'/api/auth/…'`.

**Every `/api/v1/*` route picks the session with `resolveAuthSurface({ path,
surfaceHeader })`** (`lib/auth-surface.ts`), called by `authMiddleware`. The
first rule that matches wins:

| # | Rule | Session read |
|---|------|--------------|
| 1 | Path starts with `/api/v1/admin/` | admin (the `x-hospeda-surface` header is ignored, even when it says `web`) |
| 2 | Header `x-hospeda-surface` (`AUTH_SURFACE_HEADER`), trimmed and lowercased, is exactly `admin` | admin |
| 3 | Anything else (no header, any other value) | web |

The chosen surface is stored as `c.get('authSurface')`. What it means for a
route author:

- **The admin tier is admin-session only.** A web session on `/api/v1/admin/*`
  resolves as a guest, so `adminAuthMiddleware` answers 401, not 403. A test
  that calls the admin tier needs an admin-surface cookie (in e2e,
  `signInAdminSurface` or a staff account from `createUser`).
- **Public and protected routes serve both apps.** The admin calls them with
  the header (its `adminFetch` adds it to every request), so the same route
  reads the admin session for the admin and the web session for the web. With
  the header and no admin session, the request is a guest: it never falls back
  to the web session.
- **A session whose `surface` differs from the resolved one is a guest**, on
  both surfaces (defence in depth against a shared secret; the admin instance
  additionally answers 401 `SESSION_SURFACE_MISMATCH` on its own endpoints).
- **The header is part of CORS.** `X-Hospeda-Surface` is in the
  `REQUIRED_HEADERS` the CORS config always allows
  (`utils/env-config-helpers.ts`); removing it breaks every admin request at
  the preflight.

### Machine integrations (API key, no session)

The integrations prefix serves machine callers. It is not an entity tier: no session,
no `PermissionEnum`, and the web and admin apps never call it. These routes skip the
Better Auth session middleware and inject a synthetic `RoleEnum.SYSTEM` actor
with no permissions (`_isSystemActor: false`), so the permission middleware never
runs on them; each route decides what the key allows.

| Tier | URL Prefix | Auth | Consumer |
|------|-----------|------|----------|
| Integrations | `/api/v1/integrations/*` | Per-client key, `x-hospeda-integration-key` (`integrationClientAuth`), plus a per-route scope | Outbound integration clients, e.g. the CRM (HOS-2780) |

**Integrations** (`routes/integration-machine/`, distinct from
`routes/integrations/`, which holds the MercadoLibre OAuth admin flow):

| Method | Path | Scope |
|---|---|---|
| GET | `/api/v1/integrations/events?after&limit` | `events:read` |
| GET | `/api/v1/integrations/catalog` | `catalog:read` |

- `integrationClientAuth` (`middlewares/integration-client-auth.ts`), in this
  order: no key → 401; the key's `HMAC-SHA256(pepper, key)` matches neither the
  client's current hash nor its previous hash inside the rotation grace period →
  401 (the row's hash is still compared in constant time); inactive client → 403;
  the route's scope missing → 403. Then `c.var.integrationClient` is set and the
  SYSTEM actor's id is the client uuid. An unset
  `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY` answers 401 (fail closed).
- Rate limit: 120 requests/min per client (`integrationClientRateLimit`, keyed by
  client id), on top of the general per-IP bucket.
- Bad query params → 400 `VALIDATION_ERROR`, checked after authentication, as the
  error contract orders.
- Bodies are the wire contract (`docs/contract-v1.md` of the spec): the feed is
  `{ events, nextAfter, hasMore }` and the catalog its own object, with NO
  `{ success, data }` envelope. The handlers return a raw `Response` because the
  global response formatter would wrap anything sent through `c.json`. Errors
  keep the standard error envelope.
- The catalog sends a strong `ETag` (SHA-256 of the canonical JSON without
  `generatedAt`) and answers 304 to a matching `If-None-Match`.

The admin side of integrations is an ordinary admin tier:
`/api/v1/admin/integrations/clients` (`INTEGRATION_CLIENT_VIEW` to list,
`INTEGRATION_CLIENT_MANAGE` to create, edit and rotate; every mutation writes an
audit record). Creation and rotation reveal the key or secret once; no response
ever returns the stored hash or ciphertext.

The outbox operations (HOS-2780 PR 5) sit on the same tier:

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/v1/admin/integrations/clients` | `INTEGRATION_CLIENT_VIEW` | Each client also carries `deliveryCounts` (`pending`/`failed`/`dead`); the body adds the global `oldestUntranslatedFactAgeSeconds` |
| POST | `/api/v1/admin/integrations/clients/:id/backfill` | `INTEGRATION_CLIENT_MANAGE` | Body `{ dryRun? }`. Historical events through the live translators, idempotent, never pushed. A dry run answers the report (200, inserted/skipped per type; an upper bound of a real run, which defers rows the relay still has pending). A dry run over more than 20,000 source rows answers 422 `VALIDATION_ERROR` with `reason: INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE` and `details.command`: run the script instead. A real run starts in the background of the API process and answers 202 `{ started, runId }`; its result is written to the audit log when it ends. 409 `CONFLICT` while another run goes on in the same process. Audited |
| GET | `/api/v1/admin/integrations/deliveries` | `INTEGRATION_CLIENT_VIEW` | `clientId`, `status`, `page`, `pageSize` (`createAdminListRoute`: unknown params are a 400) |
| POST | `/api/v1/admin/integrations/deliveries/requeue` | `INTEGRATION_CLIENT_MANAGE` | `{ ids }` or `{ clientId, status: failed\|dead }`. Attempts reset, due now, new 7-day window. Audited |
| GET | `/api/v1/admin/integrations/events/quarantined` | `INTEGRATION_CLIENT_VIEW` | `page`, `pageSize`. Events refused by the v1 contract, with the reason |

The same command-line backfill is `pnpm integrations:backfill --client=<slug> [--dry-run]`:
the recommended path for large loads. It runs in its own process, prints the report and
writes the same audit entry with the result.

---

## Factory Functions

Import all factories from `../../utils/route-factory`.

### Single-Resource Routes

| Factory | Tier | `skipAuth` | Use when |
|---------|------|-----------|----------|
| `createSimpleRoute` | System | configurable | Health checks, info endpoints, non-entity GET/POST |
| `createPublicRoute` | Public | `true` | Public GET for a single resource |
| `createProtectedRoute` | Protected | `false` | Authenticated write on own resource |
| `createAdminRoute` | Admin | `false` | Admin write/read on any resource |
| `createCRUDRoute` | Any | configurable | Generic CRUD - use tier-specific factories instead |
| `createOpenApiRoute` | Any | configurable | Alias - same as `createCRUDRoute` |

### Paginated List Routes

| Factory | Tier | `skipAuth` |
|---------|------|-----------|
| `createPublicListRoute` | Public | `true` |
| `createProtectedListRoute` | Protected | `false` |
| `createAdminListRoute` | Admin | `false` |
| `createListRoute` | Any | configurable |

`createListRoute` and its tier variants automatically merge `PaginationQuerySchema` (`page`, `pageSize`) with any custom `requestQuery` fields. Unknown query parameters are rejected with 400.

### Handler Signatures

#### Simple route

```typescript
handler: async (ctx: Context) => Promise<ResponseData>
```

#### CRUD / public / protected / admin route

```typescript
handler: async (
  ctx: Context,
  params: Record<string, unknown>,   // validated path params
  body: Record<string, unknown>,     // validated request body
  query?: Record<string, unknown>   // validated query params
) => Promise<ResponseData>
```

**List route** - handler must return `{ items, pagination }`:

```typescript
handler: async (ctx, params, body, query) => {
  return {
    items: result.data?.items || [],
    pagination: getPaginationResponse(result.data?.total || 0, { page, pageSize })
  };
}
```

### Route Options

All factories accept an `options` field:

```typescript
options?: {
  skipAuth?: boolean;
  skipValidation?: boolean;
  customRateLimit?: { requests: number; windowMs: number };
  middlewares?: MiddlewareHandler[];    // prepended before handler
  authorizationLevel?: AuthorizationLevel;
  requiredPermissions?: PermissionEnum[];
  ownership?: OwnershipConfig;
}
```

The tier-specific factories (`createPublicRoute`, `createProtectedRoute`, `createAdminRoute`, `createPublicListRoute`, `createProtectedListRoute`, `createAdminListRoute`) set `skipAuth` and inject the correct auth middleware automatically. Pass `requiredPermissions` at the top level of the config (not inside `options`) when using these factories.

---

## Standard Admin List Query Params

All admin list routes use entity-specific schemas that extend `AdminSearchBaseSchema` from `@repo/schemas`.

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `page` | `number` | `1` | Page number (1-based) |
| `pageSize` | `number` | `20` | Items per page (max 100) |
| `search` | `string?` | - | Text search across name/title/description |
| `sort` | `string` | `createdAt:desc` | Format: `field:asc` or `field:desc` |
| `status` | `all\|DRAFT\|ACTIVE\|ARCHIVED` | `all` | Lifecycle status filter |
| `includeDeleted` | `boolean` | `false` | Include soft-deleted records |
| `createdAfter` | `ISO 8601 date?` | - | Lower bound on `createdAt` |
| `createdBefore` | `ISO 8601 date?` | - | Upper bound on `createdAt` |

Entity schemas extend this base and add entity-specific filters (e.g., `destinationId`, `category`, `isFeatured`).

```typescript
// Example entity admin search schema
import { AdminSearchBaseSchema, createBooleanQueryParam } from '@repo/schemas';

export const AccommodationAdminSearchSchema = AdminSearchBaseSchema.extend({
  destinationId: z.string().uuid().optional(),
  // Strict 'true' | 'false' query boolean. Never z.coerce.boolean() (HOS-410).
  isFeatured: createBooleanQueryParam('Filter by featured status')
});
```

---

## Entity Route Directory Structure

```
src/routes/<entity>/
  index.ts              # Re-exports from subdirectories only
  public/
    index.ts            # Assembles public router and exports it
    list.ts             # createPublicListRoute
    getById.ts          # createPublicRoute
    getBySlug.ts        # createPublicRoute
    ...
  protected/
    index.ts            # Assembles protected router and exports it
    create.ts           # createProtectedRoute
    update.ts           # createProtectedRoute
    patch.ts            # createProtectedRoute
    purge.ts            # createProtectedRoute  (PB12: the owner deletes; HOS-1477 retired softDelete)
    import-from-url.ts  # createProtectedRoute (non-CRUD action: stateless URL import; OR-permission check + lazy AI quota)
    ...
  admin/
    index.ts            # Assembles admin router and exports it
    list.ts             # createAdminListRoute
    getById.ts          # createAdminRoute
    create.ts           # createAdminRoute
    update.ts           # createAdminRoute
    patch.ts            # createAdminRoute
    purge.ts            # createAdminRoute  (action 23: PB12 at the owner's request; HOS-1477 retired delete/hardDelete/restore)
    batch.ts            # createAdminRoute
    ...
```

### Entity Barrel (`index.ts`)

The entity barrel only re-exports. No route registration happens here.

```typescript
// src/routes/accommodation/index.ts
export { adminAccommodationRoutes }     from './admin/index.js';
export { protectedAccommodationRoutes } from './protected/index.js';
export { publicAccommodationRoutes }    from './public/index.js';
```

### Tier Index Pattern

Each tier's `index.ts` creates a router, mounts all route files onto it, and exports the result.

```typescript
// src/routes/accommodation/admin/index.ts
import { createRouter } from '../../../utils/create-app';
import { adminListAccommodationsRoute }   from './list';
import { adminCreateAccommodationRoute }  from './create';
import { adminGetAccommodationByIdRoute } from './getById';
// ...

const app = createRouter();

app.route('/', adminListAccommodationsRoute);
app.route('/', adminCreateAccommodationRoute);
app.route('/', adminGetAccommodationByIdRoute);
// ...

export { app as adminAccommodationRoutes };
```

### Registration in `routes/index.ts`

```typescript
import {
  adminAccommodationRoutes,
  protectedAccommodationRoutes,
  publicAccommodationRoutes
} from './accommodation';

// Public tier
app.route('/api/v1/public/accommodations',     publicAccommodationRoutes);

// Protected tier
app.route('/api/v1/protected/accommodations',  protectedAccommodationRoutes);

// Admin tier
app.route('/api/v1/admin/accommodations',      adminAccommodationRoutes);
```

---

## Entities

The following entities use the three-tier structure:

| Entity | Public routes | Protected routes | Admin routes |
|--------|:---:|:---:|:---:|
| `accommodation` | yes | yes | yes |
| `destination` | yes | yes | yes |
| `event` | yes | yes | yes |
| `post` | yes | yes | yes |
| `amenity` | yes | yes | yes |
| `feature` | yes | yes | yes |
| `attraction` | yes | yes | yes |
| `point-of-interest` | yes | no | yes (HOS-143) |
| `poi-category` | no | no | yes (list/search catalog only, HOS-144 NG-1) |
| `tag` | yes | no | yes |
| `event-location` | yes | yes | yes |
| `event-organizer` | yes | yes | yes |
| `post-sponsor` | no | no | yes (admin-only) |
| `owner-promotion` | yes (legacy router) | no | yes |
| `views` | yes (capture only) | yes (read own/all) | no |
| `venue` | yes | yes | yes |
| `venue/reviews` | yes (approved only) | yes (create) | yes (full moderation) |
| `experience` | yes | yes | yes |
| `experience/reviews` | yes (approved only) | yes (create) | yes (full moderation) |
| `accommodation/external-listings` | no | yes (owner CRUD) | no |
| `accommodation/external-reputation` | yes (GET cached block) | yes (master-toggle, refresh) | yes (force-disable) |

---

## Permission Model

Admin routes declare required `PermissionEnum` values at the route level. The middleware checks that the actor holds **all** listed permissions.

```typescript
// src/routes/accommodation/admin/create.ts
import { PermissionEnum } from '@repo/schemas';
import { createAdminRoute } from '../../../utils/route-factory';

export const adminCreateAccommodationRoute = createAdminRoute({
  method: 'post',
  path: '/',
  summary: 'Create accommodation',
  description: 'Creates a new accommodation. Admin only.',
  tags: ['Accommodations'],
  requiredPermissions: [PermissionEnum.ACCOMMODATION_CREATE],
  requestBody: AccommodationCreateInputSchema,
  responseSchema: AccommodationAdminSchema,
  handler: async (ctx, _params, body) => {
    const actor = getActorFromContext(ctx);
    const result = await accommodationService.create(actor, body as AccommodationCreateInput);

    if (result.error) {
      throw new ServiceError(result.error.code as ServiceErrorCode, result.error.message);
    }

    return result.data;
  }
});
```

Protected routes may also require permissions via `requiredPermissions`. The difference is that protected routes check the actor is authenticated first, then check permissions - they do not require admin-level access.

### Common Accommodation Permissions

```
ACCOMMODATION_CREATE
ACCOMMODATION_UPDATE_OWN
ACCOMMODATION_UPDATE_ANY
ACCOMMODATION_DELETE_OWN
ACCOMMODATION_DELETE_ANY
ACCOMMODATION_RESTORE_ANY
ACCOMMODATION_HARD_DELETE
ACCOMMODATION_VIEW_ALL
ACCOMMODATION_PUBLISH
```

All values follow the pattern `<ENTITY>_<ACTION>` in the enum, mapping to dot-notation strings (e.g., `accommodation.create`). Always reference `PermissionEnum` from `@repo/schemas`; never use raw strings.

---

## How to Add a New Entity

### 1. Create the directory structure

```bash
mkdir -p src/routes/<entity>/{public,protected,admin}
```

### 2. Create public routes

```typescript
// src/routes/<entity>/public/list.ts
import { createPublicListRoute } from '../../../utils/route-factory';
import { EntityPublicSchema, EntitySearchHttpSchema } from '@repo/schemas';
import { EntityService, ServiceError } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';

const entityService = new EntityService({ logger: apiLogger });

export const publicListEntityRoute = createPublicListRoute({
  method: 'get',
  path: '/',
  summary: 'List entities',
  description: 'Returns a paginated list of public entities',
  tags: ['Entities'],
  requestQuery: EntitySearchHttpSchema.shape,
  responseSchema: EntityPublicSchema,
  handler: async (ctx, _params, _body, query) => {
    const actor = getActorFromContext(ctx);
    const { page, pageSize } = extractPaginationParams(query || {});
    const result = await entityService.list(actor, { page, pageSize });

    if (result.error) {
      throw new ServiceError(result.error.code as ServiceErrorCode, result.error.message);
    }

    return {
      items: result.data?.items || [],
      pagination: getPaginationResponse(result.data?.total || 0, { page, pageSize })
    };
  }
});
```

```typescript
// src/routes/<entity>/public/getById.ts
import { createPublicRoute } from '../../../utils/route-factory';
import { z } from 'zod';

export const publicGetEntityByIdRoute = createPublicRoute({
  method: 'get',
  path: '/:id',
  summary: 'Get entity by ID',
  description: 'Returns a single public entity by ID',
  tags: ['Entities'],
  requestParams: { id: z.string().uuid() },
  responseSchema: EntityPublicSchema,
  handler: async (ctx, params) => {
    const actor = getActorFromContext(ctx);
    const result = await entityService.findById(actor, params.id as string);

    if (result.error) {
      throw new ServiceError(result.error.code as ServiceErrorCode, result.error.message);
    }

    return result.data;
  }
});
```

```typescript
// src/routes/<entity>/public/index.ts
import { createRouter } from '../../../utils/create-app';
import { publicListEntityRoute }     from './list';
import { publicGetEntityByIdRoute }  from './getById';

const app = createRouter();

app.route('/', publicListEntityRoute);
app.route('/', publicGetEntityByIdRoute);

export { app as publicEntityRoutes };
```

### 3. Create protected routes

```typescript
// src/routes/<entity>/protected/create.ts
import { createProtectedRoute } from '../../../utils/route-factory';
import { PermissionEnum } from '@repo/schemas';

export const protectedCreateEntityRoute = createProtectedRoute({
  method: 'post',
  path: '/',
  summary: 'Create entity',
  description: 'Creates a new entity for the authenticated user',
  tags: ['Entities'],
  requiredPermissions: [PermissionEnum.ENTITY_CREATE],
  requestBody: EntityCreateInputSchema,
  responseSchema: EntityProtectedSchema,
  handler: async (ctx, _params, body) => {
    const actor = getActorFromContext(ctx);
    const result = await entityService.create(actor, body as EntityCreateInput);

    if (result.error) {
      throw new ServiceError(result.error.code as ServiceErrorCode, result.error.message);
    }

    return result.data;
  }
});
```

```typescript
// src/routes/<entity>/protected/index.ts
import { createRouter } from '../../../utils/create-app';
import { protectedCreateEntityRoute } from './create';

const app = createRouter();

app.route('/', protectedCreateEntityRoute);

export { app as protectedEntityRoutes };
```

### 4. Create admin routes

```typescript
// src/routes/<entity>/admin/list.ts
import { createAdminListRoute } from '../../../utils/route-factory';

export const adminListEntityRoute = createAdminListRoute({
  method: 'get',
  path: '/',
  summary: 'List all entities (admin)',
  description: 'Returns all entities including deleted ones',
  tags: ['Entities'],
  requestQuery: EntityAdminSearchSchema.shape,
  responseSchema: EntityAdminSchema,
  handler: async (ctx, _params, _body, query) => {
    const actor = getActorFromContext(ctx);
    const { page, pageSize } = extractPaginationParams(query || {});
    const result = await entityService.list(actor, { page, pageSize });

    if (result.error) {
      throw new ServiceError(result.error.code as ServiceErrorCode, result.error.message);
    }

    return {
      items: result.data?.items || [],
      pagination: getPaginationResponse(result.data?.total || 0, { page, pageSize })
    };
  }
});
```

```typescript
// src/routes/<entity>/admin/index.ts
import { createRouter } from '../../../utils/create-app';
import { adminListEntityRoute }   from './list';
import { adminCreateEntityRoute } from './create';
// ...

const app = createRouter();

app.route('/', adminListEntityRoute);
app.route('/', adminCreateEntityRoute);

export { app as adminEntityRoutes };
```

### 5. Create the entity barrel

```typescript
// src/routes/<entity>/index.ts
export { adminEntityRoutes }     from './admin/index.js';
export { protectedEntityRoutes } from './protected/index.js';
export { publicEntityRoutes }    from './public/index.js';
```

### 6. Register in `routes/index.ts`

```typescript
import {
  adminEntityRoutes,
  protectedEntityRoutes,
  publicEntityRoutes
} from './<entity>';

// Inside setupRoutes():
app.route('/api/v1/public/<entity>s',     publicEntityRoutes);
app.route('/api/v1/protected/<entity>s',  protectedEntityRoutes);
app.route('/api/v1/admin/<entity>s',      adminEntityRoutes);
```

---

## View Tracking Routes (SPEC-159)

View tracking uses a non-standard layout: one public write endpoint and four protected
read endpoints, all under the `views` path. There is no admin tier.

### Public capture

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `POST` | `/api/v1/public/views` | None (`skipAuth: true`) | Fire-and-forget; always returns **202 Accepted**. Bot UA matches get a fake-202 (no signal to crawlers). Rate limited to **30 requests/min per IP**. |

Request body: `{ entityType: 'ACCOMMODATION' | 'POST' | 'EVENT', entityId: uuid }`.
`visitorHash` is computed **server-side** (daily-salted SHA-256 of truncated IP + UA); raw IPs
are never stored. See the privacy note in `docs/guides/view-tracking-privacy.md`.

### Interaction capture (HOS-2256)

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `POST` | `/api/v1/public/interactions` | None (`skipAuth: true`) | Records a tap on a venue, accommodation or experience page element (`PHONE_CLICK`, `MAP_CLICK`, `WEBSITE_CLICK`, `INSTAGRAM_CLICK`, `TICKET_CLICK`, `WHATSAPP_CLICK`, `EVENT_IMPRESSION`, `UNIT_GROUP_VIEW`; the valid kinds depend on the vertical, HOS-2187: accommodation phone/website/WhatsApp/unit group view, experience phone/website/WhatsApp). Same contract as the view beacon: bot UA gets a fake 202, **30 requests/min per IP**, always 202. The only non-2xx is **400 `VALIDATION_ERROR`** for a malformed body. |

Request body: `{ entityType: 'VENUE', entityId: uuid, kind, eventId?: uuid, eventIds?: uuid[], unitGroupId?: uuid }`. `eventId` is required
for `TICKET_CLICK`; `EVENT_IMPRESSION` accepts either one `eventId` or a batch of `eventIds` (1..30, deduplicated,
venue-only, HOS-2265 — the agenda section emits ONE beacon per page). `eventId` and `eventIds` are mutually
exclusive; `eventIds` is only valid for `EVENT_IMPRESSION`. A listing that does not exist or
is not published, an `eventId`/`eventIds` of another listing, the owner's own tap and a DB error all answer
202 without inserting (no existence oracle). The visitor hash never uses the user id.
Rows live in `entity_interactions`, never in `entity_views`.

`unitGroupId` (HOS-4128) names a unit group of a complex or hotel, on `ACCOMMODATION` only: required by
`UNIT_GROUP_VIEW`, optional on `WHATSAPP_CLICK`, a 400 on any other kind. A group that is not a live one of the
listing still answers 202: the WhatsApp tap is stored without it and the view is not stored. A view counts once
per visitor, group and Argentina day, and is never a contact (`CONTACT_INTERACTION_KINDS`).

### Protected reads

| Method | Path | Permission | Response |
|--------|------|-----------|---------|
| `GET` | `/api/v1/protected/views/accommodations/me?window=7d\|30d` | `ACCOMMODATION_VIEW_OWN` | `[{ entityId, unique, total }]` scoped to the actor's own accommodations only |
| `GET` | `/api/v1/protected/views/posts?window=7d\|30d` | `POST_VIEW_ALL` | `[{ entityId, unique, total }]` for requested post ids |
| `GET` | `/api/v1/protected/views/events?window=7d\|30d` | `EVENT_VIEW_ALL` | `[{ entityId, unique, total }]` for requested event ids |
| `GET` | `/api/v1/protected/views/:entityType/:entityId/traffic-stats?window=7d\|30d\|90d` | See below | Umami-backed traffic stats for one owned listing (see below) |

### Units of complexes and hotels (HOS-55)

Base: `/api/v1/protected/accommodations/{id}`. The gate is `listingAccess` on the listing; prices travel in pesos.

| Method | Path | Gate | Response |
|--------|------|------|---------|
| `GET` | `/units` | `READ_OWN` | `{ unitNoun, plannedUnitCount, groups, usage }`: groups in order with their units and amenities, and the published units against the plan maximum (`null` without a cap) |
| `PUT` | `/family` | `EDIT` | `{ family, type, unitNoun, plannedUnitCount, slug }`. Only until the first publication (409 `FAMILY_LOCKED`). Body `{ family, type, unitNoun?, plannedUnitCount?, confirmDiscard? }`; going back to a common listing deletes the units, and asks first (409 `UNITS_WOULD_BE_DISCARDED`) |
| `PUT` | `/unit-noun` | `EDIT` | `{ unitNoun }` |
| `POST` | `/unit-groups` | `EDIT` | **201** the group with its 1 to 50 units, all in draft |
| `PUT` | `/unit-groups/order` | `EDIT` | `{ groupIds }`; the body names every live group once |
| `PATCH` | `/unit-groups/{groupId}` | `EDIT` | The group. `version` is required: an old one answers 409 `STALE_VERSION`, and taking away what a published unit needs 409 `PUBLISHED_UNIT_REQUIREMENT` |
| `GET` | `/unit-groups/{groupId}/media` | `READ_OWN` | `{ media, maxPhotos }`: every visible photo in order, in any moderation state; `maxPhotos` is `null` without a maximum; the archived ones come apart in `archivedMedia` |
| `POST` | `/unit-groups/{groupId}/media` | `EDIT` + `max_photos_per_unit` | **201** `{ media }`, last in the group |
| `PUT` | `/unit-groups/{groupId}/media/order` | `EDIT` | `{ mediaIds }`; the body names every visible photo of the group once, and the first is its cover |
| `POST` | `/unit-groups/{groupId}/media/{mediaId}/restore` | `EDIT` | **201** `{ media }`: an archived photo back, last in the group; 403 `LIMIT_REACHED` when the group is full (judged under the lock, HOS-55) |
| `POST` | `/unit-groups/{groupId}/units` | `EDIT` | **201** `{ units }`, only the new ones |
| `POST` | `/units/occupancy/batch` | `EDIT` of the calendar (`can_use_calendar`) and `ACCOMMODATION_OCCUPANCY_MANAGE` | `{ occupancy }`, what those units have in the range afterwards. Body `{ unitIds, from, to, action: 'block' \| 'free', note? }`, `to` is the check-out. All or nothing: a taken night answers 409 `UNIT_DATES_TAKEN` |
| `POST` | `/units/visibility` | `EDIT`, and the unit cap of the family | `{ groups, usage }`, as `GET /units`. Body `{ publish, hide }`, unit ids without repetitions. All or nothing, judged on the final result: 409 `LISTING_NOT_PUBLISHED` when publishing in a listing that is not published, 422 `UNIT_INCOMPLETE`, 403 `LIMIT_REACHED`, 409 `LAST_OPERATIVE_UNIT` |
| `GET` | `/units/stats?days=30` | `READ_OWN` + `view_unit_stats` | `{ from, to, unitNoun, totals, generalInquiries, groups }` of the last 30 Argentina days, today included; `30` is the only period. `groups` has every live group, also with zeros. `totals` are of the whole listing and not the sum of the rows: an inquiry for two groups is one, and a deleted group has no row but still counts. `occupancyPct` is `null` without possible nights |
| `PATCH` | `/units/{unitId}` | `EDIT` | The unit; `{ name?, outOfService? }` |
| `DELETE` | `/units/{unitId}?occupancyToken=&keepGroup=` | `EDIT` | `{ deleted }`. The last unit of a group takes the group and its photos; with `keepGroup=true`, for a client that did not warn about it, it answers 409 `ALREADY_EXISTS` with `reason: 'LAST_UNIT_OF_GROUP'` instead and deletes nothing. 409 `LAST_OPERATIVE_UNIT` in a published listing. With nights taken from today on (Argentina) it answers 409 `UNIT_HAS_FUTURE_OCCUPANCY`; sending back its `occupancyToken` confirms, and another booking in between asks again. Past nights stay; its calendars are disconnected and its export link stops working |
| `DELETE` | `/unit-groups/{groupId}?occupancyToken=` | `EDIT` | `{ deleted }`. The same, over all its units and with a single token |
| `GET` | `/units/calendar-sync/status` | owner, or `ACCOMMODATION_VIEW_ALL`; no plan | `{ units: [{ unitId, connections }] }`: every live unit, one connection per provider it ever had. One query, it never asks Google and never returns a feed URL |
| `POST` | `/units/{unitId}/calendar-sync/connect-ical` | `EDIT` + `can_sync_external_calendar` and `ACCOMMODATION_OCCUPANCY_MANAGE` | **201** the state of the connection after its first sync. Body `{ provider: 'airbnb' \| 'booking' \| 'other', feedUrl }`. 409 `CALENDAR_ALREADY_CONNECTED`, 422 `CALENDAR_SELF_IMPORT` |
| `POST` | `/units/{unitId}/calendar-sync/google/connect` | same | **201** `{ authorizeUrl }`, the consent screen of Google. Body `{ returnTo? }`. The browser comes back to the fixed callback of common listings (below) |
| `GET` | `/units/{unitId}/calendar-sync/google/calendars` | same | `{ calendars, selectedCalendarId }` of the account of that unit. 404 without an active connection, 503 when Google fails |
| `PUT` | `/units/{unitId}/calendar-sync/google/calendar` | same | `{ calendarId, calendarName, sync }`. Body `{ calendarId }`. Replaces the nights of the previous calendar in that unit only. 409 `CALENDAR_ALREADY_CONNECTED` leaves the previous one with its nights; 400 when it is not of the account |
| `POST` | `/units/{unitId}/calendar-sync` | same | **201** the result of the sync; a failed one is `status: 'error'`. Body `{ provider? }`, `google` by default |
| `DELETE` | `/units/{unitId}/calendar-sync/{provider}?purgeFuture=` | `EDIT` and `ACCOMMODATION_OCCUPANCY_MANAGE`; not the calendar key | `{ disconnected }`. `purgeFuture=true` also deletes the dates that came from that calendar, from today on (Argentina); by default they stay |
| `GET` | `/common-areas` | `READ_OWN` | `{ commonAreas }` in order, each with the `mediaIds` of its visible photos |
| `POST` | `/common-areas` | `EDIT` | **201** the area. The 31st answers 400 |
| `PATCH` | `/common-areas/{areaId}` | `EDIT` | The area |
| `DELETE` | `/common-areas/{areaId}` | `EDIT` | Its photos stay in the general gallery without the area |

The photo of a common area is a photo of the general gallery: `POST /media` and `PATCH /media/{mediaId}` take
`commonAreaId`, and it counts for the cap of the gallery.

A common listing answers 422 `FAMILY_HAS_NO_UNITS` on all of them but `/family` and the calendars of one unit, where
no `unitId` is its own and the answer is 404. The other way round, a complex or hotel answers 422 `UNIT_REQUIRED` on
`/calendar-sync/connect-ical`, `/connect-google`, `/google/calendars`, `/google/calendar`, `/sync`, `/status` and
`DELETE /calendar-sync/{provider}`. Literal paths are registered before the ones with a parameter (`routes/accommodation/protected/units/index.ts`). The image of a group photo is uploaded with
`POST /api/v1/protected/media/upload-entity` and `unitGroupId`, which judges it by the cap of the group.

**Coming back from Google (HOS-4098).** `GET /api/v1/protected/accommodations/calendar-sync/google/callback` serves a
common listing and a unit; which one is in the one-time `state`, on the server. It always answers a 302 to the web with
`calendarSync` and `accommodationId`, plus `unitId` for a unit. A unit adds three results to `connected` and `error`:
`choose-calendar` (the account is connected, but its main calendar already feeds another unit or listing of the owner:
nothing is read until they choose one with the `PUT` above, and the status says `needsCalendarSelection: true`),
`unit-gone` (it was deleted, or the listing deleted or handed to another owner) and `duplicate` (the same clash when the
unit already reads a calendar). A refusal, that is `unit-gone` or `duplicate`, saves nothing and leaves a connection the unit
already had as it was; the new permission is revoked at Google unless an active connection uses, or may use, that
account. The iCal address of a Google calendar and the same calendar connected by permission count as one.

#### The same units, from the panel (HOS-4051)

Base: `/api/v1/admin/accommodations/{id}`, for any listing. Same bodies, answers, rules and codes as the owner's
routes above: `/units`, `/unit-noun`, `/unit-groups`, `/unit-groups/order`, `/unit-groups/{groupId}` and its `/units`,
`/media` and `/media/order`, `/units/visibility`, `/units/{unitId}`, `/units/occupancy/batch` and `/common-areas`.
`/family` and the external calendars have no route here.

| What | Permission |
|------|-----------|
| `GET /units`, `GET /common-areas` | `ACCOMMODATION_VIEW_ALL` |
| `GET /occupancy` (its rows name the unit) | `ACCOMMODATION_OCCUPANCY_VIEW` |
| Write groups, units and common areas | `ACCOMMODATION_UPDATE_ANY` and `LISTING_FOREIGN_CONTENT_EDIT` |
| Write the photos of a group | `ACCOMMODATION_GALLERY_MANAGE` and `LISTING_FOREIGN_CONTENT_EDIT` |
| Block and free nights | `ACCOMMODATION_OCCUPANCY_MANAGE` and `LISTING_FOREIGN_CONTENT_EDIT` |

Without the permission the answer is the same 403 whether the listing exists or not. The unit cap, the photo cap and
the calendar entitlement are those of the plan of the OWNER, never of who edits. Each write of content leaves one
support edit (`listing.edited`), in its transaction; blocking nights leaves none, as on the owner's side.

### Contact and favorite metrics (HOS-2187, HOS-920)

| Method | Path | Gate | Response |
|--------|------|------|---------|
| `GET` | `/api/v1/protected/accommodations/{id}/stats?window=1d\|7d\|30d\|90d` | `view_advanced_stats` (listing access, `READ_OWN`) | `{ window, engagement }`: contact attempts per channel with a daily series, current saves and distinct savers in the window |
| `GET` | `/api/v1/protected/experiences/{id}/stats?window=...` | same | same shape |
| `GET` | `/api/v1/protected/venues/{id}/stats?window=7d\|30d\|90d` | same (HOS-2261) | its legacy fields plus the same `engagement` block, additively |
| `POST` | `/api/v1/protected/host-trades/{id}/contact-click` | `HOST_TRADE_VIEW` | Always **202** `{ accepted: true }`; one count per account, provider and 30-minute bucket; the provider's own taps and inactive providers count zero |
| `GET` | `/api/v1/protected/host-trades/mine/contact-stats` | row ownership (`owner_user_id`) | `{ total, measuredSince }` lifetime-to-date; 404 when the caller owns no provider listing |

A day before counting began is `null` in a daily series, never `0`; `measuredSince` is when the
metric was first recorded. Foreign listings answer 404. The MCP `get_listing_stats` tool reads the
same service (`ListingEngagementService`), so panel and assistant agree for the same window.

The three view-count reads above are cached by the global cache middleware. Unique-visitor counts are **approximate** (cookieless
dedup — see privacy note). The `window` query param is required (`7d` or `30d`).

### Traffic stats (HOS-2119)

`GET /api/v1/protected/views/:entityType/:entityId/traffic-stats?window=7d|30d|90d` returns referrers, countries, devices and,
for accommodations only, the contact funnel. Source: `apps/api/src/routes/views/protected/traffic-stats.ts`.

- **Entity types:** `ACCOMMODATION`, `VENUE`, `EXPERIENCE`, `PARTNER`.
- **Authorization (in order):**
  1. Authentication (401) and a guest guard.
  2. ACCOMMODATION only: `ACCOMMODATION_VIEW_OWN`, checked BEFORE input validation. Venue and experience have no such permission.
  3. VENUE, EXPERIENCE and ACCOMMODATION: the `view_basic_stats` entitlement for the listing's vertical, then ownership via `findIdsByOwnerId`.
  4. PARTNER: ownership only (`partner.ownerUserId`), with no permission and no entitlement. Revoked partners are still served, mirroring `GET /protected/partners/mine/stats`.
- **404:** a foreign, soft-deleted or nonexistent listing or partner gets the identical 404.
- **Umami failure, timeout or missing config:** 200 with `available: false` and empty arrays. Umami is never surfaced as an error.
- **Response fields:** `window`, `available`, `referrers` (includes the computed `(direct)` and `(internal)` rows), `countries`, `devices`, and `contactFunnel` (accommodations only, `null` otherwise).
- **Cache:** responses are cached for 1 hour.

---

## Listing Translation Routes (HOS-2658)

One route shape, mounted on the protected tier of each listing vertical (`accommodations`,
`venues`, `experiences`). Built once in `src/routes/listing-translations/listing-translation-routes.ts`;
each vertical names its `VerticalEnum` member literally (one-vertical guard, G2).

| Method | Path | Access | What it does |
|---|---|---|---|
| `GET` | `/api/v1/protected/{vertical}/{id}/translations` | `READ_OWN` | The per-pair state projection: `en`/`pt` value and state (`auto`, `manual`, `stale`, `pending`, `noQuota`, `noEntitlement`, `noSource`) of every translatable field, plus the owner's AI status. |
| `PUT` | `/api/v1/protected/{vertical}/{id}/translations` | `EDIT` | Writes one `(field, locale)` pair by hand. It becomes MANUAL and stores the hash of the current Spanish. Never needs `ai_translate`. An empty value is a valid manual edit. |
| `POST` | `/api/v1/protected/{vertical}/{id}/translations/ai` | `EDIT` + AI gate | Regenerates the requested locales of one field from the current Spanish. The pairs return to AUTOMATIC even when they were MANUAL. Answers 200 with the updated state. |

- **Fields** are per vertical (`LISTING_TRANSLATION_FIELDS` in `@repo/schemas`): `name`,
  `summary`, `description`, `richDescription`, plus `entryNote` on venues only.
- **`richDescription`** is premium: a write naming it demands `can_use_rich_description`
  through `listingAccess.capabilities` (403 `ENTITLEMENT_REQUIRED`), and the GET omits the
  field when the plan lacks the key.
- **Errors**: 401 without a session; 400 `VALIDATION_ERROR` for a non-UUID id, `locale: 'es'`,
  a field outside the vertical's list or a value over the field max; 404 for a listing of
  somebody else (never 403); on the AI route, 403 `ENTITLEMENT_REQUIRED`
  (`details.entitlementKey = 'ai_translate'`), 403 `LIMIT_REACHED`
  (`details = { limitKey, currentCount, maxAllowed }`, plus one `quota_exceeded` `ai_usage`
  row), 400 `VALIDATION_ERROR` with `details.reason = 'NO_SOURCE_TEXT'` (also the top-level
  `error.reason`; public with debug errors off, see `error-contract.md`) when the
  Spanish is empty, and 502 `PROVIDER_ERROR` when every provider call failed.
- **Metering**: the AI route and the on-save run bill the listing OWNER on the listing's
  vertical (`ai_usage.user_id = ownerId`, feature `translate`).
- The owner PATCH routes no longer accept `*I18n` translation keys (AC-22); translations
  change only through these routes or the on-save run.
- The legacy `POST /api/v1/protected/ai/translate` now answers the gate's 403
  (`ENTITLEMENT_REQUIRED` / `LIMIT_REACHED`) instead of a 500 (AC-32), and the admin
  `POST /api/v1/admin/ai/translate` and `/override` accept `venue` and `experience`.
- `/api/v1/admin/ai/translate` and `/override` are gated by `AI_TRANSLATION_MANAGE`, held by
  SUPER_ADMIN and ADMIN (HOS-4519). `/batch` also asks for `AI_SETTINGS_MANAGE`, which covers
  the AI configuration and stays with SUPER_ADMIN.

## AI Quota Balance Route and Period (HOS-2674)

| Method | Path | Access | What it does |
|---|---|---|---|
| `GET` | `/api/v1/protected/users/me/ai-usage?scope=tourist\|owner` | session, `READ_OWN` | The current user's monthly AI quota balances and when they renew. Never cached (`Cache-Control: private, no-store`). |

- **`scope=tourist`** returns `tourist.chat` (ONE balance across `chat`, `chat_venue` and
  `chat_experience`, keyed by consumer, against `max_ai_chat_consumer_per_month`) and
  `tourist.search` (`search`, keyed by user, against `max_ai_search_per_month`).
- **`scope=owner`** returns `owner[]`: one `{ vertical, limitKey, balance }` per vertical
  (`accommodation`, `venue`, `experience`) where the user holds `ai_chat`. A vertical
  without the entitlement is absent from the array.
- **Balance shape** (`AiQuotaBalanceSchema`): `{ kind: 'unlimited', used }` or
  `{ kind: 'metered', used, limit, remaining }` with `remaining = max(0, limit - used)`, so
  `used > limit` (the transition month after the unified balance) never yields a negative.
- **Same source as the gates.** `readAiQuotaBalances` (`src/services/ai-quota-balance.ts`)
  calls `getMonthlyCallCount`, the effective-set limit read and `TOURIST_CHAT_QUOTA_FEATURES`
  that `chat.ts` uses, so the counter says `remaining 0` exactly when the gate refuses (a
  real-DB test pins it). The owner gate stays per vertical and runs BEFORE the tourist gate:
  an owner refusal never touches the tourist balance.
- **Errors**: 401 without a session or for a guest actor; 400 `VALIDATION_ERROR` for a
  missing or unknown `scope`; 500 `INTERNAL_ERROR` without echoing the cause. There is no 404:
  the resource is always "me".
- **The period is the Argentina calendar month** for EVERY monthly AI window (tourist and
  owner quotas, the operator cost ceiling, admin usage reports): `getQuotaMonthRange` in
  `@repo/ai-core`, `America/Argentina/Buenos_Aires` (fixed UTC-3), resetting on the 1st at
  00:00 local (03:00Z). `period.resetsAt` is that instant. A guard test forbids deriving a UTC
  month in AI code (rule `ai-quota-month-argentina` of `scripts/check-api-static-guards.ts`).
- **Owner refusal message.** When the OWNER's quota blocks a listing chat, the pre-stream
  `403 LIMIT_REACHED` carries `message: 'accommodations.aiChat.ownerLimitReached'` (a
  translatable key, shared by the three verticals) with `details.limitKey` the vertical's
  owner limit key. The tourist refusal keeps `accommodations.aiChat.consumerLimitReached`,
  now with the unified `currentCount`.

---

## Venue Routes (SPEC-239)

Venue listings follow the standard three-tier structure mounted at:

- `/api/v1/public/venues` — public reads, no auth
- `/api/v1/protected/venues` — owner-scoped edits, session required
- `/api/v1/admin/venues` — full CRUD, `PermissionEnum.VENUE_*` / `EXPERIENCE_*`

Reviews have their own admin sub-router mounted at
`/api/v1/admin/venues/reviews`.

### Public tier

| Method | Path | Notes |
|--------|------|-------|
| `GET` | `/api/v1/public/venues` | Paginated list (filter by type, priceRange, destinationId, isFeatured, ownerId) |
| `GET` | `/api/v1/public/venues/{id}` | Get by UUID; 404 when not publicly visible |
| `GET` | `/api/v1/public/venues/slug/{slug}` | Get by URL slug; null when not found |
| `GET` | `/api/v1/public/venues/destination/{destinationId}` | Paginated list filtered by destination |
| `GET` | `/api/v1/public/venues/{venueId}/faqs` | Ordered FAQ list (displayOrder ASC NULLS LAST) |
| `GET` | `/api/v1/public/venues/{venueId}/reviews` | Paginated APPROVED-only reviews |

### Protected tier (session required, owner-scoped)

| Method | Path | Permission | Notes |
|--------|------|-----------|-------|
| `GET` | `/api/v1/protected/venues/mine` | Auth only (owner-scoped) | Returns the session owner's OWN listings as summaries; `listOwn` hard-scopes to ownerId. Registered before `/{id}` (SPEC-249) |
| `GET` | `/api/v1/protected/venues/{id}` | Auth only | Returns `VenueProtectedSchema` (includes ownerId, contactInfo, audit fields) |
| `PATCH` | `/api/v1/protected/venues/{id}` | `VENUE_EDIT_OWN` (single perm, SPEC-253 D2=b) | Operational fields only; identity fields silently stripped by Zod |
| `POST` | `/api/v1/protected/venues/{id}/faqs` | `VENUE_EDIT_OWN` | displayOrder auto-assigned as max+1 |
| `PUT` | `/api/v1/protected/venues/{id}/faqs/{faqId}` | `VENUE_EDIT_OWN` | Update existing FAQ |
| `DELETE` | `/api/v1/protected/venues/{id}/faqs/{faqId}` | Auth only | Removal always allowed |
| `PUT` | `/api/v1/protected/venues/{id}/faqs/reorder` | `VENUE_EDIT_OWN` | Bulk displayOrder update |
| `GET` | `/api/v1/protected/venues/{id}/photo-allowance` | none (`listingAccess` READ_OWN: ownership is the gate) | HOS-2495: the photo cap step 7 enforces (`ListingPhotoAllowanceSchema`): `LIMITED` / `UNLIMITED` / `NONE` with `used`, `hiddenCount`, `coverAllowed` and a `breakdown` that adds up to the cap or is `null`. An owner without coverage gets `status: 'NONE'`, never a 403; a foreign listing answers **404**. The shared web photo editor reads it. |
| `POST` | `/api/v1/protected/venues/{venueId}/reviews` | `VENUE_REVIEW_CREATE` (HOS-3133) | Also requires the reviewer to hold `write_reviews`. Order: 401 unauthenticated → 403 account verification / route permission → 400 input shape → 404 listing missing or not visible → 403 `ENTITLEMENT_REQUIRED` without `write_reviews`. Review is APPROVED unless the content filter holds it PENDING (HOS-3116); one per user per listing enforced |

### Admin tier

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `GET` | `/api/v1/admin/venues` | `VENUE_VIEW_ALL` | Paginated list with full admin details |
| `POST` | `/api/v1/admin/venues` | `VENUE_CREATE` | Create listing |
| `GET` | `/api/v1/admin/venues/options` | Panel access only | Lightweight `{id, label, slug, type, destination}` for relation selectors |
| `POST` | `/api/v1/admin/venues/batch` | `VENUE_VIEW_ALL` | Resolve multiple UUIDs to display labels |
| `GET` | `/api/v1/admin/venues/{id}` | `VENUE_VIEW_ALL` | Full admin details |
| `PUT` | `/api/v1/admin/venues/{id}` | `VENUE_EDIT_ALL` | Full update |
| `PATCH` | `/api/v1/admin/venues/{id}` | `VENUE_EDIT_ALL` | Partial update |
| `POST` | `/api/v1/admin/venues/{id}/purge` | `LISTING_PURGE_ON_REQUEST` (V5 chain, evaluated on the owner) | Action 23: runs PB12 at the owner's request, with a mandatory reason. The only staff delete; there is no soft delete, hard delete or restore of a listing (HOS-1477, AC:V6:25) |
| `POST` | `/api/v1/admin/venues/{id}/assign-owner` | `VENUE_EDIT_ALL` | Set or replace the `VENUE_OWNER` |
| `GET` | `/api/v1/admin/venues/{id}/faqs` | `VENUE_VIEW_ALL` | All FAQs including drafts |
| `POST` | `/api/v1/admin/venues/{id}/faqs` | `VENUE_EDIT_ALL` | Add FAQ |
| `PUT` | `/api/v1/admin/venues/{id}/faqs/{faqId}` | `VENUE_EDIT_ALL` | Update FAQ |
| `DELETE` | `/api/v1/admin/venues/{id}/faqs/{faqId}` | `VENUE_EDIT_ALL` | Remove FAQ |
| `PATCH` | `/api/v1/admin/venues/{id}/faqs/reorder` | `VENUE_EDIT_ALL` | Bulk displayOrder update |

### Venue Reviews — Admin

Reviews are mounted on a separate sub-router at `/api/v1/admin/venues/reviews`.

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `GET` | `/api/v1/admin/venues/reviews` | `VENUE_MODERATE_REVIEW` | All reviews including PENDING and REJECTED |
| `GET` | `/api/v1/admin/venues/reviews/{id}` | `VENUE_MODERATE_REVIEW` | Full review with moderation fields |
| `PUT` | `/api/v1/admin/venues/reviews/{id}` | `VENUE_EDIT_ALL` + `VENUE_MODERATE_REVIEW` | Update review content |
| `DELETE` | `/api/v1/admin/venues/reviews/{id}` | `VENUE_MODERATE_REVIEW` | Soft delete |
| `POST` | `/api/v1/admin/venues/reviews/{id}/moderate` | `VENUE_MODERATE_REVIEW` | Approve or reject; triggers rating recompute |

---

## Experience Routes (SPEC-240)

Experience listings follow the standard three-tier structure mounted at:

- `/api/v1/public/experiences` — public reads, no auth
- `/api/v1/protected/experiences` — owner-scoped edits, session required
- `/api/v1/admin/experiences` — full CRUD, `PermissionEnum.VENUE_*`

Reviews have their own admin sub-router mounted at
`/api/v1/admin/experiences/reviews`.

### Public tier

| Method | Path | Notes |
|--------|------|-------|
| `GET` | `/api/v1/public/experiences` | Paginated list (filter by type, destinationId, isFeatured, ownerId) |
| `GET` | `/api/v1/public/experiences/{id}` | Get by UUID; 404 when not publicly visible |
| `GET` | `/api/v1/public/experiences/slug/{slug}` | Get by URL slug; null when not found |
| `GET` | `/api/v1/public/experiences/destination/{destinationId}` | Paginated list filtered by destination |
| `GET` | `/api/v1/public/experiences/{experienceId}/faqs` | Ordered FAQ list (displayOrder ASC NULLS LAST) |
| `GET` | `/api/v1/public/experiences/{experienceId}/reviews` | Paginated APPROVED-only reviews |

### Protected tier (session required, owner-scoped)

| Method | Path | Permission | Notes |
|--------|------|-----------|-------|
| `GET` | `/api/v1/protected/experiences/mine` | Auth only (owner-scoped) | Returns the session owner's OWN listings as summaries; `listOwn` hard-scopes to ownerId. Registered before `/{id}` (SPEC-249) |
| `GET` | `/api/v1/protected/experiences/{id}` | Auth only | Returns `ExperienceProtectedSchema` (includes ownerId, contactInfo, audit fields) |
| `PATCH` | `/api/v1/protected/experiences/{id}` | `EXPERIENCE_EDIT_OWN` (single perm, SPEC-253 D2=b) | Operational fields only; identity fields silently stripped by Zod |
| `POST` | `/api/v1/protected/experiences/{id}/faqs` | `EXPERIENCE_EDIT_OWN` | displayOrder auto-assigned as max+1 |
| `PUT` | `/api/v1/protected/experiences/{id}/faqs/{faqId}` | `EXPERIENCE_EDIT_OWN` | Update existing FAQ |
| `DELETE` | `/api/v1/protected/experiences/{id}/faqs/{faqId}` | Auth only | Removal always allowed |
| `PUT` | `/api/v1/protected/experiences/{id}/faqs/reorder` | `EXPERIENCE_EDIT_OWN` | Bulk displayOrder update |
| `GET` | `/api/v1/protected/experiences/{id}/photo-allowance` | none (`listingAccess` READ_OWN: ownership is the gate) | HOS-2495: the photo cap step 7 enforces (`ListingPhotoAllowanceSchema`): `LIMITED` / `UNLIMITED` / `NONE` with `used`, `hiddenCount`, `coverAllowed` and a `breakdown` that adds up to the cap or is `null`. An owner without coverage gets `status: 'NONE'`, never a 403; a foreign listing answers **404**. The shared web photo editor reads it. |
| `POST` | `/api/v1/protected/experiences/{experienceId}/reviews` | `EXPERIENCE_REVIEW_CREATE` (HOS-3133) | Also requires the reviewer to hold `write_reviews`. Order: 401 unauthenticated → 403 account verification / route permission → 400 input shape → 404 listing missing or not visible → 403 `ENTITLEMENT_REQUIRED` without `write_reviews`. Review is APPROVED unless the content filter holds it PENDING (HOS-3116); one per user per listing enforced |

### Admin tier

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `GET` | `/api/v1/admin/experiences` | `EXPERIENCE_VIEW_ALL` | Paginated list with full admin details |
| `POST` | `/api/v1/admin/experiences` | `EXPERIENCE_CREATE` | Create listing |
| `GET` | `/api/v1/admin/experiences/options` | Panel access only | Lightweight `{id, label, slug, type, destination}` for relation selectors |
| `POST` | `/api/v1/admin/experiences/batch` | `EXPERIENCE_VIEW_ALL` | Resolve multiple UUIDs to display labels |
| `GET` | `/api/v1/admin/experiences/{id}` | `EXPERIENCE_VIEW_ALL` | Full admin details |
| `PUT` | `/api/v1/admin/experiences/{id}` | `EXPERIENCE_EDIT_ALL` | Full update |
| `PATCH` | `/api/v1/admin/experiences/{id}` | `EXPERIENCE_EDIT_ALL` | Partial update |
| `POST` | `/api/v1/admin/experiences/{id}/purge` | `LISTING_PURGE_ON_REQUEST` (V5 chain, evaluated on the owner) | Action 23: runs PB12 at the owner's request, with a mandatory reason. The only staff delete; there is no soft delete, hard delete or restore of a listing (HOS-1477, AC:V6:25) |
| `POST` | `/api/v1/admin/experiences/{id}/toggle-subscription` | `EXPERIENCE_EDIT_ALL` | Toggle MercadoPago subscription active/inactive |
| `POST` | `/api/v1/admin/experiences/{id}/assign-owner` | `EXPERIENCE_EDIT_ALL` | Set or replace the `EXPERIENCE_OWNER` |
| `GET` | `/api/v1/admin/experiences/{id}/faqs` | `EXPERIENCE_VIEW_ALL` | All FAQs including drafts |
| `POST` | `/api/v1/admin/experiences/{id}/faqs` | `EXPERIENCE_EDIT_ALL` | Add FAQ |
| `PUT` | `/api/v1/admin/experiences/{id}/faqs/{faqId}` | `EXPERIENCE_EDIT_ALL` | Update FAQ |
| `DELETE` | `/api/v1/admin/experiences/{id}/faqs/{faqId}` | `EXPERIENCE_EDIT_ALL` | Remove FAQ |
| `PATCH` | `/api/v1/admin/experiences/{id}/faqs/reorder` | `EXPERIENCE_EDIT_ALL` | Bulk displayOrder update |

### Experience Reviews — Admin

Reviews are mounted on a separate sub-router at `/api/v1/admin/experiences/reviews`.

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `GET` | `/api/v1/admin/experiences/reviews` | `EXPERIENCE_MODERATE_REVIEW` | All reviews including PENDING and REJECTED |
| `GET` | `/api/v1/admin/experiences/reviews/{id}` | `EXPERIENCE_MODERATE_REVIEW` | Full review with moderation fields |
| `PUT` | `/api/v1/admin/experiences/reviews/{id}` | `EXPERIENCE_EDIT_ALL` + `EXPERIENCE_MODERATE_REVIEW` | Update review content |
| `DELETE` | `/api/v1/admin/experiences/reviews/{id}` | `EXPERIENCE_MODERATE_REVIEW` | Soft delete |
| `POST` | `/api/v1/admin/experiences/reviews/{id}/moderate` | `EXPERIENCE_MODERATE_REVIEW` | Approve or reject; triggers rating recompute |

---

## Venue and Experience Owner Routes (HOS-166)

There is no umbrella router for these two verticals. The empty public and admin tiers were deleted, and the
owner self-service routes live next to the rest of each vertical, following the
accommodation pattern (`POST /` to create, `POST /{id}/purge` to delete through PB12):

- `/api/v1/protected/venues` (OpenAPI tag `Venue`)
- `/api/v1/protected/experiences` (OpenAPI tag `Experience`)

### Protected tier

Every route here authorises on **row ownership** (`actor.id === listing.ownerId`)
on top of `VENUE_EDIT_OWN` / `EXPERIENCE_EDIT_OWN`, except the two routes below that
declare no permission on purpose. The permission says "may edit *a* listing of their
own" and does not identify *which*, so on its own it would let any
`VENUE_OWNER` / `EXPERIENCE_OWNER` act on any listing. A listing that is somebody
else's answers the same **404** as one that does not exist (HOS-600).

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `POST` | `/api/v1/protected/venues/` | none (authenticated session) | Owner self-service create (HOS-687: this is how an account BECOMES an owner). The listing is born `PRIVATE`/`DRAFT`; `createForOwner` grants the `VENUE_OWNER` role in the same transaction. |
| `POST` | `/api/v1/protected/experiences/` | none (authenticated session) | Same, for `EXPERIENCE_OWNER`. The CHECKED owner-create schema also enforces the pricing rule (400). |
| `POST` | `/api/v1/protected/venues/{id}/purge` | none (`listingAccess` DELETE: ownership is the gate) | PB12: the owner deletes one of their own listings; it moves to `PURGED` and its content is erased for good. A foreign listing answers **404**. Replaced the retired `DELETE /{id}` draft delete (HOS-1477, AC:V6:25). |
| `POST` | `/api/v1/protected/experiences/{id}/purge` | none (`listingAccess` DELETE: ownership is the gate) | Same, for experiences. |

---

## Provider Trade Category Catalog Routes (HOS-919)

A provider holds 1..10 categories from an editable two-level catalog (group, then
category) instead of one enum value. The link is the `r_host_trade_category` join,
and the write surface is `categoryIds` on the host-trade create/update schemas
(admin only; the owner schema forbids it).

| Tier | Method | Path | `requiredPermissions` | Notes |
|------|--------|------|-----------------------|-------|
| Public | `GET` | `/api/v1/public/host-trade-categories` | none | Active groups with their active categories, ordered by group weight, category weight and name. One query. Feeds the anonymous alliance form and the directory filter. |
| Admin | `GET`, `POST` | `/api/v1/admin/host-trade-category-groups` | `HOST_TRADE_CATEGORY_VIEW` / `_CREATE` | Groups. `slug` is immutable after creation and stays reserved after a soft delete. |
| Admin | `GET`, `PATCH`, `DELETE` | `/api/v1/admin/host-trade-category-groups/{id}` | `_VIEW` / `_UPDATE` / `_DELETE` | |
| Admin | `POST` | `/api/v1/admin/host-trade-category-groups/{id}/restore` | `_RESTORE` | |
| Admin | `GET`, `POST` | `/api/v1/admin/host-trade-categories` | `_VIEW` / `_CREATE` | Categories. Search spans slug, per-locale names and per-locale keywords. |
| Admin | `GET`, `PATCH`, `DELETE` | `/api/v1/admin/host-trade-categories/{id}` | `_VIEW` / `_UPDATE` / `_DELETE` | |
| Admin | `POST` | `/api/v1/admin/host-trade-categories/{id}/restore` | `_RESTORE` | |

Rules worth knowing before touching them:

- **`CATEGORY_IN_USE` is a 409.** Soft-deleting a category that at least one
  NON-deleted provider still links is refused, and so is soft-deleting a group that
  still has non-deleted categories. Deactivating (`lifecycleState: INACTIVE`) is always
  allowed and providers keep the category. The service rule is the first line; the
  `RESTRICT` foreign keys on `r_host_trade_category.category_id` and
  `host_trade_categories.group_id` are the backstop. See
  [`error-contract.md`](./error-contract.md).
- **Every catalog write purges the `host-trade-categories` cache tag**
  (`CACHE_TAG_HOST_TRADE_CATEGORIES`, `purgeHostTradeCategoriesCache` in
  `@repo/service-core`), because the public catalog is cached.
- **Directory filters are any-of.** `categories` takes catalog slugs; a provider
  holding several of them matches once, unknown slugs match nothing.
- **Reads carry `categories`** (`id`, `slug`, `nameI18n`, `groupSlug`), hydrated with
  one batched query per page, in catalog order. The legacy single `category` column
  is no longer read or written.
- The alliance lead form sends `categorySlugs`; the slugs are validated against the
  active catalog on submit and resolved to ACTIVE categories at approval.
- **Approving a `service_provider` lead can skip provisioning** (HOS-2339). When none
  of the chosen categories is ACTIVE (`no-active-category`) or the lead predates the
  typed fields (`legacy-lead-without-typed-fields`), the lead is still `approved`.
  `POST /api/v1/admin/alliance/leads/{id}/mark-handled` then answers the lead plus an
  optional `provisioning: { provisioned, reason?, hostTradeId? }` (absent for
  rejections and other kinds). The dedicated retry is
  `POST /api/v1/admin/alliance/leads/{id}/provision` (`ALLIANCE_LEAD_MANAGE`, no
  body): idempotent, re-runs provisioning only, never sends the approval email, and
  mints and sends a claim invite only when it newly creates the listing for a lead
  with no applicant user. A skip is a 200 outcome, not an error; a non-provider lead
  answers 422 `NOT_A_SERVICE_PROVIDER`, a lead that is not `approved` answers 409
  `LEAD_NOT_APPROVED`.

---

## Partner Type Catalog Routes (HOS-2336)

A partner's type is a row of the admin-managed `partner_types` catalog, referenced
by `partners.type_id` (FK `RESTRICT`). Release N dual-writes the legacy
`partners.type` enum (the value when the slug has one, `NULL` otherwise); release
N+1 makes `type_id` NOT NULL and drops the enum.

| Tier | Method | Path | `requiredPermissions` | Notes |
|------|--------|------|-----------------------|-------|
| Public | `GET` | `/api/v1/public/partner-types` | none | ACTIVE types ordered by weight, then Spanish name, with `nameI18n`. Feeds the partner forms. |
| Admin | `GET`, `POST` | `/api/v1/admin/partner-types` | `PARTNER_TYPE_VIEW` / `_CREATE` | List rows carry `partnerCount`. `slug` is immutable and stays reserved after a soft delete (409 `ALREADY_EXISTS`). |
| Admin | `GET`, `PATCH`, `DELETE` | `/api/v1/admin/partner-types/{id}` | `_VIEW` / `_UPDATE` / `_DELETE` | A body with `slug` answers 400. |
| Admin | `POST` | `/api/v1/admin/partner-types/{id}/restore` | `_RESTORE` | |

Rules worth knowing before touching them:

- **`PARTNER_TYPE_IN_USE` is a 409 with a public `details.count`.** Deactivating or
  soft-deleting a type that a non-deleted partner uses is refused. The check locks
  the type `FOR UPDATE`; every partner write reads its type `FOR SHARE`, so the two
  serialize.
- **Partner writes take `typeId`.** It must be ACTIVE, unless it is the partner's
  current type (saving other fields of a partner whose type was deactivated never
  forces a change). Partner-application approval sends `typeId` too.
- **Reads carry the type.** Admin reads embed `partnerType` (`id`, `slug`,
  `nameI18n`, `lifecycleState`); public partner reads carry
  `type: { slug, name, nameI18n } | null`. `?type=` filters take a catalog slug.
- **Every catalog write purges the `catalog-partner-types` cache tag**
  (`CACHE_TAG_PARTNER_TYPES`, `purgePartnerTypesCache`). The public partner page
  carries the tag, so a rename reaches it. Admin and protected partner writes
  and admin partner-type writes also evict the API's in-process cache for
  `/api/v1/public/partners` (`mountPartnerCacheInvalidation`, HOS-2368), so the
  re-render after the edge purge does not refetch a stale `type.name`.
- Approve-and-provision of a partner alliance lead re-validates the lead's slug
  against ACTIVE types and answers `201` with `reason: 'no-active-partner-type'`
  when it is not.

---

## Host-Trade Benefit Usage and Review Routes (HOS-376)

The provider directory's write surface: one party declares that a benefit was
used, the counterpart confirms it, and only a confirmed usage unlocks a review.

**This is the repo's first "A declares, B confirms" flow.** Nothing else here
works this way, so do not look for a precedent — there is none. Three
consequences shape every route below.

### 1. The shared transitions are ROLE-BLIND

`confirm`, `reject` and `reject/undo` are ONE endpoint each, serving both sides.
The row's `declaredBy` decides who the counterpart is; the endpoint never
branches on the actor's role. That is not a simplification — an account can be a
host AND a provider at once (`host-provider@local.test` is seeded precisely to
prove it), so there is no single role to branch on. A "tidy-up" that added one
would break exactly that account and keep every single-role caller working,
which is the worst way for it to break.

They therefore declare **no `requiredPermissions`**, and a static guard
(rule `host-trade-usage-endpoint-shape` of `scripts/check-api-static-guards.ts`) fails CI
if one appears — see point 2 for why that matters.

### 2. Every foreign path answers 404, never 403

Confirming a usage that is not yours — INCLUDING your own declaration (AC-6) —
answers `NOT_FOUND`. A 403 anywhere on this surface would confirm that the id
exists, turning the endpoint into an existence oracle for rows that name two
people, a date and a free-text note about work done at somebody's address.

The corollary on the admin side: the permission gate runs BEFORE the row lookup,
so an unauthorised caller gets `FORBIDDEN` whether the id exists or not.
Reversing that order leaks existence through the error code.

### 3. Ownership authorises, permissions do not

An approved provider is an ordinary account holding no `HOST_TRADE_*`
permission, so the provider-side routes are gated by **row ownership** (the same
shape as `/host-trades/mine`, HOS-278 AC-7). Requiring a permission would lock
every provider out of their own listing. The one exception is the QR
declaration, which requires `HOST_TRADE_VIEW`: that is the weakly-verified
branch, and the permission is what stops a passer-by who scanned a sticker on a
van from declaring a usage.

### Protected tier — the host

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `POST` | `/api/v1/protected/host-trades/{slug}/usages` | `HOST_TRADE_VIEW` | The QR channel. `declaredBy=HOST`, `creationChannel=QR`; the host IS the session, so the path carries no identification mechanism. 422 `PROVIDER_REVOKED`, 403 `DECLARATION_SUSPENDED`, 409 `USAGE_PENDING_EXISTS`. Rate-limited per user. |
| `GET` | `/api/v1/protected/host-trades/usages/pending` | — | The confirmation inbox. Scoped to the actor server-side, never to a caller-supplied id. |
| `GET` | `/api/v1/protected/host-trades/usages/pending-count` | — | Feeds the navigation badge, from the same definition as the list above. |
| `GET` | `/api/v1/protected/host-trades/usages` | — | The host's own record, every state included. Deliberately NOT a widened `/usages/pending`: that one answers "what awaits your action", this one includes the host's own declarations and the CONFIRMED rows the review action depends on. |

> **Routing order matters here.** `/usages/pending` must stay registered BEFORE
> `/{slug}/usages`, or the literal is read as a slug. Same for `/usages`.

### Protected tier — the provider

Authorised by ownership of the caller's own listing; no listing means 404.

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/api/v1/protected/host-trades/mine/usages` | Body carries `hostUserId` OR `hostEmail`, never both. The email channel is the spray vector and gets a far tighter rate budget than the selector. |
| `GET` | `/api/v1/protected/host-trades/mine/usages` | The provider's own declarations, filterable by status. |
| `GET` | `/api/v1/protected/host-trades/mine/linked-hosts` | The declaration selector: only hosts with a CONFIRMED usage on this listing, so it exposes nobody the provider has not already served. Carries a display name and **never an email**. |
| `GET` | `/api/v1/protected/host-trades/mine/qr` | The listing's QR as an SVG field in JSON, alongside the URL in plain text — a provider who cannot scan their own code still needs to read the destination. |

### Protected tier — shared, role-blind

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/api/v1/protected/host-trades/usages/{id}/confirm` | The only transition that moves a public counter. |
| `POST` | `/api/v1/protected/host-trades/usages/{id}/reject` | Body `{ note? }` — the note stays OPTIONAL. Rejection is the control that keeps the public counter honest, and requiring a written explanation to say "that never happened" would put friction on the one action the system most needs people to take. A rejection blocks that side from re-declaring on the pair. |
| `POST` | `/api/v1/protected/host-trades/usages/{id}/reject/undo` | Restricted to the account that REJECTED it, not merely the counterpart — otherwise the rejected party could reverse a refusal aimed at them. |

### Admin tier

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `GET` | `/api/v1/admin/host-trades/usages` | `HOST_TRADE_USAGE_VIEW_ALL` | The audit list. Resolves BOTH parties' names — "40 usos, 2 anfitriones" is only a pattern if the two hosts are legible as two hosts. |
| `POST` | `/api/v1/admin/host-trades/{id}/declaration-suspension` | `HOST_TRADE_USAGE_MANAGE` | Suspends or lifts. Suspending REQUIRES a reason; **lifting accepts none** — the asymmetry is deliberate (a suspension takes away a provider's ability to record work, and he is owed an answer when he asks why). |
| `GET` | `/api/v1/admin/host-trades/reviews` | `HOST_TRADE_REVIEW_VIEW_ALL` | Moderation queue; does not force a moderation state of its own. |
| `POST` | `/api/v1/admin/host-trades/reviews/{id}/moderate` | `HOST_TRADE_REVIEW_MODERATE` | Approving or rejecting re-aggregates the listing in the SAME transaction. |
| `GET` | `/api/v1/admin/host-trades/replies` | `HOST_TRADE_REVIEW_VIEW_ALL` | The provider replies queue. |
| `POST` | `/api/v1/admin/host-trades/replies/{id}/moderate` | `HOST_TRADE_REVIEW_MODERATE` | Same permission as the review queue, by design: one moderator handles both sides of a conversation. |

---

## External Reputation Routes (SPEC-237)

Routes for displaying and managing external-platform reputation data
(Google Places review snippets, Booking/Airbnb aggregate ratings) on
accommodation detail pages. Mounted under the accommodation URL namespace.

Key invariant: these routes operate on a **separate cached entity**
(`accommodation_external_reputation`) and must never affect
`accommodations.averageRating`. See
[ADR-036](../../../docs/decisions/ADR-036-external-reputation-separate-entity.md)
for the full design rationale.

### Public tier

| Method | Path | Notes |
|--------|------|-------|
| `GET` | `/api/v1/public/accommodations/:id/external-reputation` | Returns the cached reputation block for all enabled platforms. No auth. Google snippets are included only when `snippetsFetchedAt` is within the 30-day TTL; they are stripped (aggregate-only) once expired. Never returns snippet text for Booking/Airbnb/generic. |

### Protected tier (session required)

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `GET` | `/api/v1/protected/accommodations/:id/external-listings` | `ACCOMMODATION_UPDATE_OWN` | List all external listing registrations for the actor's accommodation. |
| `POST` | `/api/v1/protected/accommodations/:id/external-listings` | `ACCOMMODATION_UPDATE_OWN` | Register a new external platform link (URL, platform, per-listing display flags). |
| `PATCH` | `/api/v1/protected/accommodations/:id/external-listings/:listingId` | `ACCOMMODATION_UPDATE_OWN` | Update display flags (`showReviews`, `showLink`, `showRating`) on an existing listing. |
| `DELETE` | `/api/v1/protected/accommodations/:id/external-listings/:listingId` | `ACCOMMODATION_UPDATE_OWN` | Remove an external listing registration; cascades to its reputation cache row. |
| `PATCH` | `/api/v1/protected/accommodations/:id/external-reputation/master-toggle` | `ACCOMMODATION_UPDATE_OWN` | Set `show_external_reputation` on the accommodation row. When `false`, the public detail page hides the entire external reputation block. |
| `POST` | `/api/v1/protected/accommodations/:id/external-reputation/refresh` | `ACCOMMODATION_UPDATE_OWN` | Trigger an on-demand reputation refresh. Returns **202** when any platform was enqueued async (Apify-backed), **200** when all platforms resolved inline (Google only). Rate-limited per owner — returns **429** with a `Retry-After` header when the window has not elapsed. |
| `GET` | `/api/v1/protected/accommodations/:id/external-reputation/status` | `ACCOMMODATION_UPDATE_OWN` | Lightweight poll endpoint returning per-platform `run_status` and `fetch_status`. Used by the owner panel to detect when async Apify runs have completed. Returns `{ platforms: [...] }` with current state for each registered listing. |

### Admin tier

| Method | Path | `requiredPermissions` | Notes |
|--------|------|-----------------------|-------|
| `POST` | `/api/v1/admin/accommodations/:id/external-reputation/disable` | `ACCOMMODATION_UPDATE_ANY` | Force `show_external_reputation = false` for any accommodation. Admin override — bypasses owner ownership check. |

### Environment variables required

The following env vars must be set in Coolify for the external reputation feature
to function on staging and production:

| Variable | Purpose |
|----------|---------|
| `HOSPEDA_GOOGLE_PLACES_API_KEY` | Google Places API (New) key for fetching ratings and review snippets. |
| `HOSPEDA_APIFY_TOKEN` | Apify API token used by Booking/Airbnb/generic scrapers. |
| `HOSPEDA_EXTREP_CRON_SCHEDULE` | Cron expression for the weekly refresh job. Defaults to `0 2 * * 1` (Monday 02:00 UTC). |
| `HOSPEDA_EXTREP_POLL_SCHEDULE` | Cron expression for the `poll-apify-reputation-runs` job (SPEC-250). Defaults to `*/2 * * * *` (every 2 minutes). |
| `HOSPEDA_EXTREP_APIFY_RUN_TIMEOUT_MS` | Milliseconds before the poller sweeps a stuck Apify run as timed out (SPEC-250). Defaults to `600000` (10 minutes). |

---

## Accommodation Import — Async 202+Poll Path (HOS-50 / SPEC-277 R3)

`POST /api/v1/protected/accommodations/import-from-url` runs a stateless
scrape-and-map pipeline for external listing URLs. Most sources
(`mercadolibre`, `google`, `generic`, and Booking's own JSON-LD-first tier)
resolve inline and the route returns **200** immediately. Airbnb (always) and
Booking (on its Apify-fallback branch) instead go through Apify's
`run-sync-get-dataset-items`, which can block the HTTP request for 8–120s.
For those two sources the route returns **202** with a run handle instead of
blocking, and the client polls a separate status route until the run settles
— the same 202+poll primitive introduced by SPEC-250 for external-reputation
refresh (see "External Reputation Routes" above).

`GET /api/v1/protected/accommodations/import-from-url/access` returns the
server-resolved AI entitlement/new-user decision used by the create flow. It
does not gate the structured scrape: returning users without the entitlement
still receive structured import data and a notice if AI extraction is needed.

### Why stateless

Nothing about an in-flight run is persisted server-side. The `202` response
IS the full run handle, and the client must echo it back verbatim on every
poll — the status route re-derives everything it needs from the query params
alone. This keeps the pipeline horizontally scalable (any API instance can
serve any poll) at the cost of the client owning the handle across the async
window (in-memory/localStorage state in web, TanStack Query cache in admin).

### Start: `POST /api/v1/protected/accommodations/import-from-url`

| Status | Body | When |
|---|---|---|
| `200` | `AccommodationImportResponse` (`draft`, `source`, `methodsUsed`, `partial`, optional `failureCode`/`destinationHint`/`resolvedAmenityIds`/`mediaHints`) | Source resolved synchronously (`mercadolibre`, `google`, `generic`, or Booking's JSON-LD tier). |
| `202` | `AccommodationImportAsyncStartResponse`: `{ runId, datasetId, source, startedAt, url }` | Source dispatched to the async Apify path (`airbnb`, or `booking` on its Apify-fallback branch). |

`runId`/`datasetId` come straight from Apify's `startApifyRun` (SPEC-250).
`startedAt` is an ISO-8601 timestamp the status route uses to enforce the poll
ceiling. `url` is echoed back solely so the status route's R2 fallback (below)
can re-fetch the original page — it is never used to re-detect the source.

### Poll: `GET /api/v1/protected/accommodations/import-from-url/status`

Query params are the `202` body verbatim (`runId`, `datasetId`, `source`,
`startedAt`, `url`). Response shape (`AccommodationImportStatusResponse`):

| `settled` | Other fields | Meaning |
|---|---|---|
| `false` | — | Run is still `READY`/`RUNNING`. Poll again later. |
| `true` | `draft: AccommodationImportResponse` | Run `SUCCEEDED` with a non-empty dataset; the item was mapped and finalized through the same pipeline as the synchronous `200` branch. |
| `true` | `failureCode: ImportFailureCode` | Run reached a terminal failure, or `SUCCEEDED` with an empty dataset (`nothing_found`). |

Exactly one of `draft`/`failureCode` is present when `settled: true`; both are
absent when `settled: false` — enforced by a Zod `superRefine`, not just
convention (`AccommodationImportStatusResponseSchema` in
`packages/schemas/src/entities/accommodation/accommodation-import.schema.ts`).

**Poll interval**: both clients poll every **5000ms** while `settled: false`
(`POLL_INTERVAL_MS` in `apps/web/src/hooks/use-import-status.ts`;
`computeImportStatusRefetchInterval` in
`apps/admin/src/features/accommodations/hooks/useAccommodationImportStatusQuery.ts`,
driving TanStack Query's `refetchInterval`). Both stop polling as soon as
`settled: true`.

**Poll ceiling**: `HOSPEDA_IMPORT_APIFY_TIMEOUT_MS` (default `120000`, 2 min).
Once `now - startedAt` exceeds this, the handler returns
`{ settled: true, failureCode: 'timeout' }` WITHOUT calling Apify at all — a
stalled run is never polled forever, and no poll call is spent on a run that
can no longer matter to the client.

### R2 Generic-adapter fallback: diverges from the sync path — do not "fix" this

The synchronous `import-from-url` pipeline only triggers its R2
(JSON-LD/OpenGraph `GenericAdapter`) fallback on `source_blocked`. The async
path (`resolveImportRunStatus`, in
`packages/service-core/src/services/accommodation-import/adapters/resolve-import-run-status.ts`)
triggers the SAME fallback on **both** `source_blocked` AND `provider_error`.

This is intentional, not a bug: Apify's terminal run states
(`FAILED`/`TIMED-OUT`/`ABORTED`) have no native "blocked" signal the way an
HTTP 429 or an anti-bot page does on the synchronous path. A mid-run block on
Airbnb/Booking surfaces to Apify indistinguishably from any other run
failure — i.e. as `provider_error` — so the async path widens the fallback
trigger to catch it. Without this, every real block would fall through as an
unrecoverable `provider_error` instead of getting the same "try one cheap
structured re-fetch" chance a sync-path block gets. `timeout` never triggers
the fallback on either path — a run that legitimately ran out of time is not
a blocking signal.

The fallback re-fetches the original `url` via `GenericAdapter` and accepts
the result only if it carries at least one of `name`, `summary`, or a
non-empty `imageUrls` (the same "useful fallback" rule as
`AccommodationImportService._runFallbackGenericExtract` on the sync path).
Otherwise the original failure code is kept.

**Known scope cut**: the status route's fallback does not receive an
`aiExtract` port, so AI-assisted (Strategy B) extraction is unavailable on
this branch — only the free structured pass runs. See the module doc on
`import-from-url-status.ts` for the rationale.

### Env vars

| Variable | Default | Purpose |
|---|---|---|
| `HOSPEDA_IMPORT_APIFY_TIMEOUT_MS` | `120000` | Poll ceiling for the async path (shared by the dispatch decision and the status route's timeout check). |
| `HOSPEDA_IMPORT_FETCH_TIMEOUT_MS` | `8000` | Timeout for the synchronous fetch-based extractors (`google`, `mercadolibre`, `generic`, Booking's JSON-LD tier). Not used on the async Apify path. |
| `HOSPEDA_IMPORT_FETCH_MAX_BYTES` | `3000000` | Byte cap for synchronous page fetches. |
| `HOSPEDA_IMPORT_RATE_LIMIT_RPH` | `10` | Per-user sliding-window rate limit on the start route; shared by both the sync and async dispatch branches. |
| `HOSPEDA_IMPORT_AI_MAX_CHARS` | `12000` | Char cap for AI-assisted (Strategy B) extraction; not available on the async status route's fallback. |

---

## Plan retirement migration routes (HOS-1612, ACC:17)

| Method | Path | `requiredPermissions` | Notes |
|---|---|---|---|
| `GET` | `/api/v1/admin/plan-migrations/options` | `BILLING_MIGRATE_PLAN` | Retired sources and sellable current targets. |
| `POST` | `/api/v1/admin/plan-migrations/preview` | `BILLING_MIGRATE_PLAN` | Customer direction, amounts, dates and exclusions. |
| `POST` | `/api/v1/admin/plan-migrations` | `BILLING_MIGRATE_PLAN` | Launches and audits `ACC_17`. |
| `GET` | `/api/v1/admin/plan-migrations/retired-versions` | `BILLING_MIGRATE_PLAN` | Versions nobody can buy, with their live subscriptions. |
| `GET` | `/api/v1/admin/plan-migrations` | `BILLING_MIGRATE_PLAN` | Paginated migrations and counts by cohort status. |
| `GET` | `/api/v1/admin/plan-migrations/{id}` | `BILLING_MIGRATE_PLAN` | Cohort detail with unresolved age. |
| `POST` | `/api/v1/admin/plan-migrations/{id}/cancel` | `BILLING_MIGRATE_PLAN` | Cancels pending rows and audits `ACC_17` on success. |

## Addon catalog editor routes (HOS-1625, ACC:20)

| Method | Path | `requiredPermissions` | Notes |
|---|---|---|---|
| `GET` | `/api/v1/admin/addon-catalog` | `BILLING_PUBLISH_ADDON_VERSION` | Composed catalog of addons, versions, product and live counts. |
| `POST` | `/api/v1/admin/addon-catalog/addons` | `BILLING_PUBLISH_ADDON_VERSION` | Creates addon and first immutable version; audits `ACC_20`. |
| `POST` | `/api/v1/admin/addon-catalog/addons/{addonId}/versions` | `BILLING_PUBLISH_ADDON_VERSION` | Appends an immutable version; audits `ACC_20`. |
| `POST` | `/api/v1/admin/billing-addon-products` | `BILLING_PUBLISH_ADDON_VERSION` | Creates the one saleable product; audits `ACC_20`. |

## Subscription admin browse routes (HOS-2081)

| Method | Path | `requiredPermissions` | Notes |
|---|---|---|---|
| `GET` | `/api/v1/admin/billing-subscription` | `BILLING_SUBSCRIPTION_INSPECT` | Searches by owner email/name or subscription/user id; filters by vertical and status; `page`/`pageSize` only. Audits `BILLING_READ`. |
| `GET` | `/api/v1/admin/billing-subscription/{subscriptionId}/overview` | `BILLING_SUBSCRIPTION_INSPECT` | One subscription detail: plan and version, next charge, open pause and current courtesy. Audits `BILLING_READ`. |

## AI connection routes (HOS-2184)

Protected routes that let a user see and disconnect the AI assistants (OAuth clients)
connected to the [MCP server](mcp-server.md). They act only on the caller's own
connections and are **not** behind `HOSPEDA_MCP_ENABLED`: a user must be able to
remove a connection while the feature is switched off.

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v1/protected/ai-connections` | Session | Lists the caller's connections, oldest first, with connection date and an approximate last use. `name`, `uri` and `logoUri` are client-declared and untrusted. Also carries `pendingResetReview` (`{ resetAt, connectionsBeforeReset }` or `null`), see below. |
| `DELETE` | `/api/v1/protected/ai-connections?clientId=<encoded>` | Session | Deletes the caller's consent, refresh tokens and stored access tokens for that client. 204 on success, 404 when the caller has no such connection, 400 without `clientId`. The id is a query parameter, not a path segment: CIMD client ids are URLs and a `%2F` in a path is rejected by some proxies. Audits `mcp.connection.revoked`. |
| `POST` | `/api/v1/protected/ai-connections/reset-review` | Session | Body `{ action: 'revoke_previous' \| 'keep' }`. Answers the post-password-reset question: `revoke_previous` disconnects exactly the connections made before the reset (a client connected after it is untouched) and audits each as `mcp.connection.revoked` with `reason: PASSWORD_RESET_REVIEW`; `keep` revokes nothing. Both clear the question. 200 with `{ action, revokedClientIds }`. 409 `ALREADY_EXISTS` with `reason: NO_PENDING_RESET_REVIEW` when there is nothing to answer, which is also what a repeated call gets (nothing changes), 400 for a bad body. |
| `GET` | `/api/v1/protected/ai-connections/activity` | Session | The caller's assistant history (HOS-2348): what their assistants did, newest first, from the shared `McpActivityService` reader with the scope forced to `own`. Query `page`, `pageSize` (≤ 20), `clientId`, `outcome`, `includeReads` (default `false`: writes only), `fromDate`, `toDate`, `locale` (`es`, `en` or `pt`; the page language the target links are built in; absent = `es`). Any other param (`userId`, `actorId`, `scope`, `limit`) is a 400. Items are strict-allowlisted: a listing name and link only while the caller still owns it. |
| `GET` | `/api/v1/protected/ai-connections/access` | Session | Whether the AI assistant tools answer the caller (HOS-2184 T-041): `{ hasAccess, vertical? }` (`vertical` only when refused: the plans page to link to), decided by the same `resolveAiAssistantAccess` the MCP gate runs (the `ai_assistant_access` entitlement of any owner vertical; an account with no plan in any of them is not gated). 503 `SERVICE_UNAVAILABLE` when a read failed and nothing granted it, never a `false`. |

- **404, never 403.** A client the caller has not connected answers 404, whether it
  is unknown or connected only by someone else. The response never confirms that
  the id exists.
- **Percent-encode `clientId`.** A CIMD client id is a URL, so it must go through
  `encodeURIComponent` in the path.
- Disconnecting never deletes the shared `oauth_client` row. Other users may use it.
- **Post-reset question.** Better Auth's `emailAndPassword.onPasswordReset` fires only for
  the forgot-password reset, never for a change-password while signed in. When the user has
  at least one connection at that moment, `lib/auth-password-reset-ai-review.ts` stores the
  instant in `users.settings.aiConnectionsPasswordResetAt` (the existing `settings` JSONB, so
  no migration; the key is absent from the web and admin PATCH schemas, which are strict).
  Nothing is disconnected automatically: the web asks on the next page load and the user
  answers. The marker never throws into the reset itself.

## WhatsApp assistant routes (HOS-2185)

The WhatsApp assistant lets a linked owner talk to the Hospeda tools from chat. The
full design, quotas and runbook are in [whatsapp-assistant.md](whatsapp-assistant.md);
this section is the route reference. The three route groups live in
`apps/api/src/routes/whatsapp-assistant/` (protected, admin) and
`apps/api/src/routes/webhooks/whatsapp.ts`.

**Feature flag.** `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` (default `false`) switches
the assistant off. While it is off, every protected route answers **404 `NOT_FOUND`**
as if it did not exist, after the session check (a guest still gets 401 and so never
learns whether the feature is on). The webhook handshake and the admin cost report
are NOT behind the flag.

### Protected tier (session required, own link only)

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/api/v1/protected/whatsapp-assistant/link-code` | Session | Issues a single-use `HOS-XXXX-XXXX` code valid 15 minutes and invalidates any earlier pending code of the caller. Answers `{ code, expiresAt, waMeUrl }`; `waMeUrl` opens the chat with the code prefilled and is `null` when `HOSPEDA_WHATSAPP_DISPLAY_PHONE` is not configured (the code is still issued). 409 `ALREADY_EXISTS` (`reason: WHATSAPP_ALREADY_LINKED`) when the caller already has an active link. Rate limit 10 requests/min. |
| `GET` | `/api/v1/protected/whatsapp-assistant/link` | Session | `{ linked, phoneMasked, linkedAt, hasAccess, addonAvailable, usage }`. The number is always masked, never full. `usage` is `{ count, limit }` for the Argentina calendar month (`limit` may be `'unlimited'`). Access and usage come from the plan, not from the link. Rate limit 120 requests/min. |
| `DELETE` | `/api/v1/protected/whatsapp-assistant/link` | Session | Revokes the active link (`revoked_at` is set, the row is kept as history) so the assistant stops answering that number and both the user and the number may link again. 204 on success, 404 `NOT_FOUND` when there is no active link. Rate limit 30 requests/min. |

### Admin tier

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v1/admin/whatsapp-assistant/cost-report` | `AI_SETTINGS_MANAGE` | Staff pilot cost report (spec 6.7, G-6). Query: `month` (`YYYY-MM`, Argentina calendar month, required), `metaMessagePriceMicroUsd` (optional integer, price of ONE delivered service message in micro-USD), `page` and `pageSize`. See below. |
| `GET` | `/api/v1/admin/whatsapp-assistant/link-reviews` | `WHATSAPP_LINK_REVIEW_MANAGE` | HOS-2939 queue of «Pedir revisión» requests from the bot. Query: `status` (default `PENDING`), `page`, `pageSize` (max 100). A `PENDING` request whose number has no active link any more is shown `SUPERSEDED`. Each item says whether the WhatsApp notice to the requester is still owed. |
| `GET` | `/api/v1/admin/whatsapp-assistant/link-reviews/{id}` | `WHATSAPP_LINK_REVIEW_MANAGE` | The request, the account holding the number and the requester account when known. `canResolve` is false unless it is resolvable. 404 `NOT_FOUND`. |
| `POST` | `/api/v1/admin/whatsapp-assistant/link-reviews/{id}/revoke` | `WHATSAPP_LINK_REVIEW_MANAGE` | Body `{ reason }` (10–500 chars). Revokes the number's current active link and marks the request `REVOKED`, in one transaction. 400, 404, 409 `LINK_REVIEW_NOT_PENDING`. Rate limit 30/min. 200. |
| `POST` | `/api/v1/admin/whatsapp-assistant/link-reviews/{id}/reject` | `WHATSAPP_LINK_REVIEW_MANAGE` | Body `{ reason }`. Marks the request `REJECTED`; the link stays. Same errors and limit. 200. |

`AI_SETTINGS_MANAGE` is the permission that already covers the AI usage reports, so no
permission was added. The route is a plain admin route (not `createAdminListRoute`)
because the response carries a `summary` next to `items` and `pagination`.

Response `data`:

- `items`: one row per person ordered by interactions, then LLM cost (both descending),
  then `userId`. A row holds `userId`, `name`, `email`, `interactions` (answered
  messages, never model steps), `llmCalls`, `llmCostMicroUsd` (the sum over the
  `whatsapp_assistant_step` rows), `deliveredServiceMessages`, `metaCostMicroUsd`,
  `llmCostPerInteractionMicroUsd` and `totalCostPerInteractionMicroUsd`. Money is always
  an integer micro-USD.
- `name` and `email` come from ONE batched users read for the rows of the page (never
  one read per row). A row with `userId: null` (the anonymised bucket of deleted
  users), a user that no longer exists and a soft-deleted user carry `null` for both:
  no personal data.
- `pagination`: the usual page metadata over the full row set.
- `summary`: `{ month, totalDeliveredServiceMessages, metaCostIsUpperBound: true,
  metaCostNote }`. `totalDeliveredServiceMessages` is the month's delivered or read
  service messages over the WHOLE number (every person plus messages with no linked
  user), not the page. It exists so staff can discount Meta's free service-message
  tier by hand.

The Meta price is a query parameter on purpose (G7, spec OQ-4): it is never stored or
hard-coded. Without it every Meta cost column is `null` and the counts are still
reported. Meta cost is an **upper bound**: it prices every delivered message and does
NOT subtract the free tier, which Meta applies per phone number, not per person.

### Webhook (no session, signature-gated)

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v1/webhooks/whatsapp` | Verify token | Meta handshake. Echoes `hub.challenge` with 200 only when `hub.mode` is `subscribe` and `hub.verify_token` equals `HOSPEDA_WHATSAPP_VERIFY_TOKEN` (constant-time compare); anything else is 403. Works while the assistant flag is off, so Meta can subscribe before the switch is flipped. |
| `POST` | `/api/v1/webhooks/whatsapp` | `X-Hub-Signature-256` | Signed delivery. The RAW body is read first and the HMAC is verified over those exact bytes with `HOSPEDA_WHATSAPP_APP_SECRET`. App secret unset answers **500**, a missing or bad signature **401**; in both cases nothing is stored. A verified body is ingested idempotently on `wamid` and answers 200 `{ received: true }`; a storage failure answers 500 so Meta redelivers. With the flag off the body is acknowledged with 200 and nothing is parsed or stored. A body that does not parse is logged (no content) and swallowed so Meta does not retry it forever. |

Ingestion hands the ids of the newly inserted rows to fire-and-forget processing; the
`whatsapp-inbound-recovery` cron (see [cron-system.md](cron-system.md)) is the backstop.

## Anti-Patterns

**Never PUT/POST/DELETE in the public tier.**
Public routes are read-only. Mutation endpoints belong in protected or admin tiers.

```typescript
// WRONG
export const publicCreateRoute = createPublicRoute({
  method: 'post', // mutation on a public route
  // ...
});

// CORRECT
export const protectedCreateRoute = createProtectedRoute({
  method: 'post',
  // ...
});
```

**Never skip auth on admin routes.**
Admin routes must always use `createAdminRoute` or `createAdminListRoute`. Do not pass `skipAuth: true` through `options` on an admin route.

```typescript
// WRONG
export const adminRoute = createAdminRoute({
  // ...
  options: { skipAuth: true } // negates the admin middleware
});
```

**Never check roles directly. Use `PermissionEnum`.**
Services and routes must not inspect `actor.roles` to decide access. Always use `PermissionEnum` values and let `adminAuthMiddleware` or `protectedAuthMiddleware` enforce access.

```typescript
// WRONG - in a route handler
if (!actor.roles.includes(RoleEnum.ADMIN)) {
  throw new HTTPException(403);
}

// CORRECT - declare at route level
export const adminRoute = createAdminRoute({
  requiredPermissions: [PermissionEnum.ACCOMMODATION_DELETE_ANY],
  handler: async (ctx, params) => {
    // actor already passed admin + permission checks
  }
});
```

**Never mix tiers in one router.**
Each tier index file must only contain routes belonging to that tier. Do not import admin route files into a public or protected index, or vice versa.

```typescript
// WRONG
// src/routes/accommodation/public/index.ts
import { adminCreateAccommodationRoute } from '../admin/create'; // wrong tier
app.route('/', adminCreateAccommodationRoute);

// CORRECT - each tier index only mounts its own routes
```

---

## Response Format

All factory functions wrap handler return values in the standard envelope automatically.

#### Success

```json
{
  "success": true,
  "data": { },
  "metadata": {
    "timestamp": "2026-01-01T00:00:00.000Z",
    "requestId": "req_abc123"
  }
}
```

**Paginated success** (list routes)

```json
{
  "success": true,
  "data": [ ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 150,
    "totalPages": 8
  },
  "metadata": { "timestamp": "..." }
}
```

#### Error

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Accommodation not found"
  },
  "metadata": { "timestamp": "..." }
}
```

HTTP status codes set by the factory:

| Method | Success code |
|--------|-------------|
| GET | 200 |
| POST | 201 |
| PUT / PATCH | 200 |
| DELETE (with body) | 200 |
| DELETE (no body) | 204 |

---

## CORS — media routes

Media upload and delete routes (`POST /api/v1/admin/media/upload`, `DELETE /api/v1/admin/media`, `POST /api/v1/protected/media/upload`) inherit the global CORS configuration from `src/middlewares/cors.ts` (`createCorsMiddleware` → `getCorsConfig`). No per-route CORS override is applied.

| Setting | Value (default) | Source |
|---------|-----------------|--------|
| Allowed origins | `HOSPEDA_SITE_URL` (web) and `HOSPEDA_ADMIN_URL` (admin) | `API_CORS_ORIGINS` env (comma-separated) |
| Allowed methods | `GET, POST, PUT, DELETE, PATCH, OPTIONS` | `API_CORS_ALLOW_METHODS` env |
| Allowed headers | `Content-Type, Authorization, X-Requested-With` | `API_CORS_ALLOW_HEADERS` env |
| Credentials | `true` (forced `false` if any origin is `*`) | `API_CORS_ALLOW_CREDENTIALS` env |
| Preflight cache (`Access-Control-Max-Age`) | `86400` seconds | `API_CORS_MAX_AGE` env |

Per-route notes:

- The `OPTIONS` preflight is handled by Hono's CORS middleware before authentication runs, so unauthenticated browsers can negotiate the upload contract without hitting `401`.
- Multipart uploads MUST send `Content-Type: multipart/form-data; boundary=...` (the boundary is set by the browser — clients should not override it manually). Cookie-based auth flows additionally rely on `Authorization` being present in `API_CORS_ALLOW_HEADERS`.
- Wildcard origins (`*`) are incompatible with credentialed uploads: `createCorsMiddleware` automatically downgrades `credentials` to `false` in that case (see `src/middlewares/cors.ts`). Production deployments must enumerate explicit origins for the web and admin apps.

See also: `apps/api/docs/cors-configuration.md` for the global CORS configuration reference and `originVerificationMiddleware` defense-in-depth check.

---

## Public-Response Contract (SPEC-210 PR5)

Every public route (created via `createPublicRoute`, `createPublicListRoute`, or
`createSimpleRoute`) MUST declare a concrete, non-permissive `responseSchema`.
This is a compile-time requirement (TypeScript will reject the call if the field
is omitted) and a runtime backstop enforced by `stripWithSchema`.

### Rules

1. **`responseSchema` is required.** Omitting it from `CreateOpenApiRouteInterface`
   or `SimpleRouteInterface` is a TypeScript compile error.

2. **`stripWithSchema` is fail-closed.** When called without a `responseSchema`
   it throws `ServiceError(INTERNAL_ERROR)` immediately — it never returns data
   unchanged. Routes that bypass the factory and call `createResponse` directly
   (e.g. the raw conversation public routes) must pass the schema explicitly.

3. **`createPaginatedResponse` is fail-closed.** Same policy as `stripWithSchema`:
   throws `ServiceError(INTERNAL_ERROR)` when no `responseSchema` is supplied.

4. **Schemas must be concrete.** `assertConcretePublicSchema` (exported from
   `response-helpers.ts`) rejects permissive top-level schemas at boot time:
   - `z.any()` — ZodAny
   - `z.unknown()` — ZodUnknown
   - `z.record(...)` at the top level — ZodRecord
   - `z.object({}).passthrough()` — ZodObject with `unknownKeys === 'passthrough'`

   Only the **top level** is checked. Nested `z.record()` inside a `z.object()`
   field is valid (e.g. the `limits: z.record(z.string(), z.number())` field in
   `billing/public/listPlans.ts`).

### Raw-route pattern

Routes that cannot use the factory (e.g. the public conversation routes which
need custom rate limiters and inline body validation) must follow this pattern:

```ts
// 1. Define or import a concrete schema that matches the exact response shape.
const MyResponseSchema = z.object({ status: z.string() });

// 2. Pass it as the 4th arg to createResponse.
return createResponse(payload, c, 200, MyResponseSchema);
```

### References

- `SPEC-210` — Tier enforcement and public-response field-leak prevention
- `SPEC-087` — Response-schema strict mode (drift is a server bug, not a fallback)
- `SPEC-062` — Tier-appropriate field exposure at runtime
- `src/utils/response-helpers.ts` — `stripWithSchema`, `createPaginatedResponse`, `assertConcretePublicSchema`
- `src/utils/route-factory.ts` — `CreateOpenApiRouteInterface.responseSchema`

---

## Related Documentation

- `docs/development/route-factories.md` - factory API reference
- `docs/ACTOR_SYSTEM.md` - actor resolution and `getActorFromContext`
- `docs/development/actor-system.md` - actor patterns in handlers
- `docs/ERROR_HANDLING.md` - `ServiceError` and `handleRouteError`
- `docs/development/response-factory.md` - `ResponseFactory` reference
- `packages/schemas/src/common/admin-search.schema.ts` - `AdminSearchBaseSchema`
- `packages/schemas/src/enums/permission.enum.ts` - full `PermissionEnum` listing
