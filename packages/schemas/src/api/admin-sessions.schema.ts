import { z } from 'zod';

/** Number of other sessions removed for the calling account. */
export const AdminRevokeOtherSessionsResponseSchema = z.object({
    revokedCount: z.number().int().nonnegative()
});
