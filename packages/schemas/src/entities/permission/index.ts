// Permission management schemas

// Re-export related schemas from user entity for convenience
export {
    type UserPermissionAssignment,
    UserPermissionAssignmentSchema
} from '../user/permission.schema.js';
export { RolePermissionAssignmentSchema } from '../user/role.schema.js';
// Access level schemas (public, protected, admin)
export * from './permission.access.schema.js';
// HTTP operations
export * from './permission.http.schema.js';
export * from './permission.management.schema.js';
export * from './permission.panel-access.schema.js';
// SUPER_ADMIN-exclusive permission set (HOS-1460 / V5.6)
export * from './permission.super-admin-exclusive.schema.js';
// Permissions only the SUPER_ADMIN role holds: the ADMIN / SUPER_ADMIN split (HOS-4498)
export * from './permission.super-admin-only.schema.js';
// Trusted-editor bundle (HOS-374 §5.1.2 / OQ-1)
export * from './permission.trusted-editor.schema.js';
