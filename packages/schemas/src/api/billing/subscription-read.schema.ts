import { z } from 'zod';

/** Public fields returned when reading one subscription. */
export const SubscriptionReadSchema = z.object({
    id: z.string().uuid(),
    vertical: z.string().nullable(),
    /** Billing option the subscription is anchored to; lets a rejected attempt be restarted for the same plan (HOS-1979). */
    billingOptionId: z.string().uuid().nullable(),
    /** Email the payer declared for this attempt's authorization; lets a retry reuse it (HOS-1890, HOS-1979). */
    declaredPayerEmail: z.string().nullable(),
    status: z.string(),
    class: z.string(),
    paymentMethod: z.string().nullable(),
    nextChargeAt: z.date().nullable(),
    serviceEndsAt: z.date().nullable(),
    createdAt: z.date(),
    subject: z
        .object({
            id: z.string().uuid(),
            displayName: z.string().optional(),
            email: z.email().optional(),
            /** The account was closed or deleted. */
            deleted: z.boolean().optional()
        })
        .optional(),
    currentPlan: z
        .object({
            planName: z.string(),
            planSlug: z.string(),
            versionLabel: z.string().optional(),
            cycle: z.string()
        })
        .optional()
});

/** One subscription response without amounts or provider details. */
export type SubscriptionRead = z.infer<typeof SubscriptionReadSchema>;
