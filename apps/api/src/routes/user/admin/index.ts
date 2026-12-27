/**
 * Admin user routes
 * Routes that require admin-level access
 */
import { createRouter } from '../../../utils/create-app';
import { adminBanUserRoute, adminUnbanUserRoute } from './ban';
import { adminUserBatchRoute } from './batch';
import {
    adminAccountClosurePreviewRoute,
    adminCloseAccountOnRequestRoute
} from './close-on-request';
import { adminCreateUserRoute } from './create';
import { adminDeleteUserRoute } from './delete';
import { adminGetUserEffectiveSetRoute } from './effective-set';
import { adminGetUserByIdRoute } from './getById';
import { adminSetInternalAccountRoute } from './internal-account';
import { adminListUsersRoute } from './list';
import { adminUserOptionsRoute } from './options';
import { adminPatchUserRoute } from './patch';
import {
    adminAssignUserPermissionRoute,
    adminGetUserPermissionsRoute,
    adminRevokeUserPermissionRoute,
    adminSetTrustedEditorRoute
} from './permissions';
import { adminRestoreUserRoute } from './restore';
import { adminGetUserRoleHistoryRoute } from './role-history';
import { adminGetUserRolesRoute, adminGrantUserRoleRoute, adminRevokeUserRoleRoute } from './roles';
import { adminUserStatsRoute } from './stats';
import { adminGetUserTrialSummaryRoute } from './trial-summary';
import { adminUpdateUserRoute } from './update';

const app = createRouter();

// GET / - List all users
app.route('/', adminListUsersRoute);

// GET /stats - Aggregated stats for admin dashboard (SPEC-155 T-012)
// NOTE: registered before /:id routes to prevent the param segment from
// matching the literal string "stats".
app.route('/', adminUserStatsRoute);

// GET /options - Lightweight relation-selector lookup (SPEC-169 §5.5)
// Registered before /:id so Hono does not resolve "options" as a UUID param
app.route('/', adminUserOptionsRoute);

// GET /:id/effective-set (HOS-1638, AC:B13a:23) — before the bare /:id routes.
app.route('/', adminGetUserEffectiveSetRoute);

// GET /:id/trial-summary (HOS-1677, V8a fila 4, mitad panel)
app.route('/', adminGetUserTrialSummaryRoute);

// Per-user permission overrides (SPEC-170). Registered BEFORE the /:id routes
// so "permissions" is never matched as a bare /:id segment.
// GET    /:id/permissions
// POST   /:id/permissions
// DELETE /:id/permissions/:permission
app.route('/', adminGetUserPermissionsRoute);
app.route('/', adminAssignUserPermissionRoute);
app.route('/', adminRevokeUserPermissionRoute);

// Atomic trusted-editor action (HOS-374 §5.1.2 / OQ-1). Same reason as above:
// registered BEFORE the /:id routes so "trusted-editor" is never matched as a
// bare /:id segment.
// A single PUT carries the desired state (`{ trusted }`) rather than a
// POST/DELETE pair: route middlewares are per PATH and method-agnostic, so a
// pair here would both run the first-registered route's gate. See the route's
// own JSDoc.
// PUT /:id/trusted-editor
app.route('/', adminSetTrustedEditorRoute);

// Multi-role management (HOS-296). Registered BEFORE the /:id routes for the
// same reason as the permission overrides above: "roles" and "role-grants" must
// never be matched as a bare /:id segment.
// GET    /:id/role-grants
// POST   /:id/roles
// DELETE /:id/roles/:role
//
// The READ deliberately lives on its OWN path — do NOT move it back onto
// /:id/roles. Route middlewares are registered per PATH and are
// method-agnostic, so sharing the path with the POST would make the read
// additionally demand USER_UPDATE_ROLES, which CLIENT_MANAGER does not hold;
// the admin user header would then 403 for them.
app.route('/', adminGetUserRolesRoute);
app.route('/', adminGrantUserRoleRoute);
app.route('/', adminRevokeUserRoleRoute);

// Role change history (HOS-3799), on its own path like the read above.
// GET /:id/role-history
app.route('/', adminGetUserRoleHistoryRoute);

// Administrative action 24, close an account at its owner's request (ACC:24,
// HOS-1494). Registered BEFORE the /:id routes, like the sub-paths above. The
// read and the closure share path AND permission (USER_CLOSE_ON_REQUEST) on
// purpose: route middlewares are per path and method-agnostic, so one gate
// covers both.
// GET  /:id/close-on-request
// POST /:id/close-on-request
app.route('/', adminAccountClosurePreviewRoute);
app.route('/', adminCloseAccountOnRequestRoute);

// Ban and unban (HOS-2766 §6.10), the only write path of users.banned.
// Registered BEFORE the /:id routes like the sub-paths above. Each lives on its
// own path, so its USER_BLOCK gate is not shared with another method.
// POST /:id/ban
// POST /:id/unban
app.route('/', adminBanUserRoute);
app.route('/', adminUnbanUserRoute);

// Internal test account flag (HOS-3026), the only write path of
// users.is_internal_account. Registered BEFORE the /:id routes like the
// sub-paths above.
// PUT /:id/internal-account
app.route('/', adminSetInternalAccountRoute);

// POST / - Create user
app.route('/', adminCreateUserRoute);

// GET /:id - Get by ID
app.route('/', adminGetUserByIdRoute);

// PUT /:id - Update user
app.route('/', adminUpdateUserRoute);

// PATCH /:id - Patch user
app.route('/', adminPatchUserRoute);

// DELETE /:id - Soft delete user
app.route('/', adminDeleteUserRoute);

// POST /:id/restore - Restore soft-deleted user
app.route('/', adminRestoreUserRoute);

// POST /batch - Get multiple users
app.route('/', adminUserBatchRoute);

export { app as adminUserRoutes };
