/**
 * @file user.internal-account.schema.ts
 *
 * Contract of the admin internal-account route (HOS-3026):
 * `PUT /api/v1/admin/users/{id}/internal-account`.
 *
 * An internal account is a test account the team uses for smokes in production.
 * The flag is always explicit (never inferred from the email). While it is set,
 * nothing the account owns reaches the outbound integrations, and the admin
 * aggregate metrics leave it out. This route is its ONLY write path.
 */
import { z } from 'zod';

/**
 * Request body of the internal-account route: the desired state. One PUT carries
 * both directions, so marking and unmarking share one path and one permission gate.
 */
export const UserInternalAccountInputSchema = z
    .object({
        internal: z.boolean({ message: 'zodError.userInternalAccount.internal.required' })
    })
    .strict();

/** Inferred TypeScript type for {@link UserInternalAccountInputSchema}. */
export type UserInternalAccountInput = z.infer<typeof UserInternalAccountInputSchema>;

/**
 * Response of the internal-account route: the state after the call, plus who set
 * it and when. Setting the state it already has changes nothing, returns the
 * stored marker unchanged and answers `changed: false` (no audit entry is written).
 */
export const UserInternalAccountResponseSchema = z.object({
    userId: z.string().uuid(),
    isInternalAccount: z.boolean(),
    internalAccountMarkedAt: z.date().nullable(),
    internalAccountMarkedById: z.string().uuid().nullable(),
    changed: z.boolean()
});

/** Inferred TypeScript type for {@link UserInternalAccountResponseSchema}. */
export type UserInternalAccountResponse = z.infer<typeof UserInternalAccountResponseSchema>;
