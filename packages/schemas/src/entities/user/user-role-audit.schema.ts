import { z } from 'zod';
import { UserIdSchema } from '../../common/id.schema.js';
import { RoleEnumSchema } from '../../enums/role.schema.js';
import { RoleGrantActionSchema } from '../../enums/role-grant-action.schema.js';

/**
 * One change in a person's roles, as the admin panel shows it (HOS-3799).
 *
 * The rows of `user_role_audit` are immutable, so `at` is the only date.
 */
export const UserRoleHistoryEntrySchema = z.object({
    id: z.string().uuid(),
    role: RoleEnumSchema,
    action: RoleGrantActionSchema,
    at: z.date(),
    by: z
        .object({
            id: UserIdSchema,
            name: z.string().nullable().describe('Display name; null when the account has none')
        })
        .nullable()
        .describe('Who made the change; null = the system, or an account removed for good'),
    reason: z.string().nullable().describe('Free text of the operator, or an automatic reason key')
});

/** One change in a person's roles. */
export type UserRoleHistoryEntry = z.infer<typeof UserRoleHistoryEntrySchema>;
