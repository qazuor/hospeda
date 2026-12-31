/**
 * @file user.ban.schema.ts
 *
 * Contract of the admin ban routes (HOS-2766 §6.10):
 * `POST /api/v1/admin/users/{id}/ban` and `POST /api/v1/admin/users/{id}/unban`.
 *
 * Banning is the ONLY write path of `users.banned`: the service writes the ban
 * and deletes every session of the user (both apps) in one transaction.
 */
import { z } from 'zod';

/** Longest accepted ban reason, in characters. */
export const USER_BAN_REASON_MAX_LENGTH = 500;

/**
 * Request body of the ban route.
 *
 * - `reason`: 1-500 characters after trimming. Stored as `users.ban_reason`.
 * - `expiresAt`: optional ISO 8601 date-time strictly in the future. Absent
 *   means the ban does not expire.
 */
export const UserBanInputSchema = z
    .object({
        reason: z
            .string({ message: 'zodError.userBan.reason.required' })
            .trim()
            .min(1, { message: 'zodError.userBan.reason.min' })
            .max(USER_BAN_REASON_MAX_LENGTH, { message: 'zodError.userBan.reason.max' }),
        expiresAt: z
            .string({ message: 'zodError.userBan.expiresAt.invalid' })
            .datetime({ offset: true, message: 'zodError.userBan.expiresAt.invalid' })
            .refine((value) => Date.parse(value) > Date.now(), {
                message: 'zodError.userBan.expiresAt.future'
            })
            .optional()
    })
    .strict();

/** Inferred TypeScript type for {@link UserBanInputSchema}. */
export type UserBanInput = z.infer<typeof UserBanInputSchema>;

/**
 * Response of the ban and unban routes.
 *
 * - `banned`: the state after the call.
 * - `banExpires`: when the ban ends, or `null` (permanent, or unbanned).
 * - `revokedSessionCount`: still valid sessions closed by this call; expired rows are not counted. Always `0` on
 *   unban, which never touches sessions.
 */
export const UserBanResponseSchema = z.object({
    userId: z.string().uuid(),
    banned: z.boolean(),
    banExpires: z.date().nullable(),
    revokedSessionCount: z.number().int().nonnegative()
});

/** Inferred TypeScript type for {@link UserBanResponseSchema}. */
export type UserBanResponse = z.infer<typeof UserBanResponseSchema>;
