import { z } from 'zod';
import { EntityRefSchema } from '../../common/entity-ref.schema.js';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';

/** Who an act on a permanent grant is about: the person and the plans, by name (HOS-4576). */
const actSubject = {
    beneficiary: EntityRefSchema,
    plans: z.array(EntityRefSchema)
};

/** Projected effects of granting or anchoring a permanent grant. */
export const PermanentGrantPreviewResponseSchema = z.object({
    ...actSubject,
    stoppedCharges: z.array(
        z.object({
            subscriptionId: z.uuid(),
            subscription: EntityRefSchema,
            vertical: VerticalEnumSchema,
            status: z.enum([
                'ACTIVE',
                'PENDING_AUTHORIZATION',
                'GRACE_PERIOD',
                'PAUSED',
                'SUSPENDED',
                'CANCEL_SCHEDULED',
                'CANCELLED'
            ]),
            providerEmail: z.boolean()
        })
    ),
    endingCourtesies: z.array(
        z.object({
            subscriptionId: z.uuid(),
            vertical: VerticalEnumSchema,
            endsAt: z.string().datetime(),
            providerEmail: z.boolean()
        })
    ),
    closedDeferredBalances: z.array(
        z.object({
            courtesyGrantId: z.uuid(),
            vertical: VerticalEnumSchema,
            balanceMonths: z.number().int()
        })
    ),
    convertedAddons: z.array(
        z.object({
            addonInstanceId: z.uuid(),
            addonName: z.string(),
            complementSubscriptionId: z.uuid(),
            providerEmail: z.boolean()
        })
    )
});

/** Projected loss of service and addons after revocation. */
export const PermanentGrantRevocationPreviewResponseSchema = z.object({
    ...actSubject,
    permanentGrantId: z.uuid(),
    verticalsLosingService: z.array(VerticalEnumSchema),
    addonsTurnedOff: z.array(z.object({ addonInstanceId: z.uuid(), addonName: z.string() })),
    /** The add-on subscriptions the act cancels: the only charges a revocation stops. */
    stoppedCharges: z.array(z.object({ subscriptionId: z.uuid(), subscription: EntityRefSchema })),
    trialReturns: z.literal(false),
    oldDebitResumes: z.literal(false)
});

/** Path parameters for reading a beneficiary's live grant. */
export const LivePermanentGrantParamsSchema = z.object({ userId: z.uuid() });

/** Who was asked about, with their live grant and its anchors, or null when none is live. */
export const LivePermanentGrantResponseSchema = z.object({
    beneficiary: EntityRefSchema,
    grant: z
        .object({
            permanentGrantId: z.uuid(),
            includesAddons: z.boolean(),
            createdAt: z.string().datetime(),
            anchors: z.array(
                z.object({
                    vertical: VerticalEnumSchema,
                    planId: z.uuid(),
                    plan: EntityRefSchema,
                    floorPlanVersionId: z.uuid()
                })
            )
        })
        .nullable()
});

/** Parsed permanent grant effect preview. */
export type PermanentGrantPreviewResponse = z.infer<typeof PermanentGrantPreviewResponseSchema>;
/** Parsed permanent grant revocation preview. */
export type PermanentGrantRevocationPreviewResponse = z.infer<
    typeof PermanentGrantRevocationPreviewResponseSchema
>;
/** Parsed live grant lookup parameters. */
export type LivePermanentGrantParams = z.infer<typeof LivePermanentGrantParamsSchema>;
/** Parsed live grant lookup response. */
export type LivePermanentGrantResponse = z.infer<typeof LivePermanentGrantResponseSchema>;
