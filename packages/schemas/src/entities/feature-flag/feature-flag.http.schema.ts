import { z } from 'zod';
import { httpBodyBoolean } from '../../common/boolean-params.js';
import { RoleEnumSchema } from '../../enums/role.schema.js';
import { stripShapeDefaults } from '../../utils/utils.js';
import {
    FEATURE_FLAG_DESCRIPTION_MAX_LENGTH,
    FEATURE_FLAG_KEY_MAX_LENGTH,
    FeatureFlagSchema
} from './feature-flag.schema.js';

export const FeatureFlagPublicSchema = z.object({
    key: z.string(),
    enabled: z.boolean()
});

export type FeatureFlagPublic = z.infer<typeof FeatureFlagPublicSchema>;

export const FeatureFlagPublicResponseSchema = z.object({}).catchall(z.boolean());

export type FeatureFlagPublicResponse = z.infer<typeof FeatureFlagPublicResponseSchema>;

export const FeatureFlagAdminSchema = FeatureFlagSchema;

export type FeatureFlagAdmin = z.infer<typeof FeatureFlagAdminSchema>;

export const FeatureFlagAdminResponseSchema = z.object({
    featureFlag: FeatureFlagAdminSchema
});

export type FeatureFlagAdminResponse = z.infer<typeof FeatureFlagAdminResponseSchema>;

export const FeatureFlagCreateHttpSchema = z.object({
    key: z
        .string()
        .min(1)
        .max(FEATURE_FLAG_KEY_MAX_LENGTH)
        .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, {
            message: 'zodError.featureFlag.key.invalidPattern'
        }),
    description: z.string().min(1).max(FEATURE_FLAG_DESCRIPTION_MAX_LENGTH),
    enabled: httpBodyBoolean().default(false),
    isActive: httpBodyBoolean().default(true),
    forceOnUserIds: z.array(z.string().uuid()).default([]),
    forceOffUserIds: z.array(z.string().uuid()).default([]),
    enabledForRoles: z.array(RoleEnumSchema).default([])
});

export type FeatureFlagCreateHttp = z.infer<typeof FeatureFlagCreateHttpSchema>;

/** Why a flag was changed; it stays in its history. */
const FeatureFlagReasonSchema = z.string().max(500).optional();

/**
 * Body of a flag edit. `key` is refused, not ignored (HOS-3687): renaming a flag
 * would detach it from the code that reads it.
 */
export const FeatureFlagUpdateHttpSchema = z
    .object(stripShapeDefaults(FeatureFlagCreateHttpSchema.omit({ key: true }).shape))
    .partial()
    .extend({ reason: FeatureFlagReasonSchema })
    .strict();

export type FeatureFlagUpdateHttp = z.infer<typeof FeatureFlagUpdateHttpSchema>;

export const FeatureFlagToggleHttpSchema = z.object({
    isActive: z.boolean(),
    reason: FeatureFlagReasonSchema
});

export type FeatureFlagToggleHttp = z.infer<typeof FeatureFlagToggleHttpSchema>;

/** Query of a flag delete. */
export const FeatureFlagDeleteQuerySchema = z.object({
    reason: FeatureFlagReasonSchema
});

export type FeatureFlagDeleteQuery = z.infer<typeof FeatureFlagDeleteQuerySchema>;

export const FeatureFlagDeleteResponseSchema = z.object({
    success: z.boolean()
});

export type FeatureFlagDeleteResponse = z.infer<typeof FeatureFlagDeleteResponseSchema>;

/**
 * One entry of a flag's history. It names the fields that changed and never
 * carries their values (HOS-3687).
 */
export const FeatureFlagAuditLogEntrySchema = z.object({
    id: z.string().uuid(),
    action: z.string(),
    /** Empty for the entries written before the names were recorded. */
    changedFields: z.array(z.string()),
    reason: z.string().nullable(),
    performedById: z.string().uuid(),
    createdAt: z.coerce.date()
});

export const FeatureFlagAuditLogResponseSchema = z.array(FeatureFlagAuditLogEntrySchema);

export type FeatureFlagAuditLogResponse = z.infer<typeof FeatureFlagAuditLogResponseSchema>;
