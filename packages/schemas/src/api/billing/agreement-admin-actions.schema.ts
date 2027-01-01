import { z } from 'zod';
import { AdminSubscriptionStatusSchema } from './subscription-admin.schema.js';

/** Result of offering or withdrawing an agreement. */
export const AgreementWriteResponseSchema = z.strictObject({
    agreementId: z.uuid(),
    versionId: z.uuid()
});

/** Result of publishing replacement terms or a price decrease. */
export const AgreementVersionPublicationResponseSchema = z.union([
    z.strictObject({
        versionId: z.uuid(),
        changeKind: z.literal('INITIAL'),
        applied: z.literal(true),
        status: z.literal('OFFERED')
    }),
    z.strictObject({
        versionId: z.uuid(),
        changeKind: z.literal('DECREASE'),
        applied: z.literal(true),
        status: z.literal('ACTIVE')
    }),
    z.strictObject({
        versionId: z.uuid(),
        changeKind: z.literal('DECREASE'),
        applied: z.literal(false),
        status: z.literal('APPLYING')
    })
]);

/** Result of retrying a pending decrease. */
export const AgreementApplyResponseSchema = z.strictObject({
    versionId: z.uuid(),
    status: z.enum(['ACTIVE', 'APPLYING'])
});
/** Result of abandoning a pending decrease. */
export const AgreementAbandonResponseSchema = z.strictObject({
    versionId: z.uuid(),
    status: z.literal('FAILED')
});
/** Service end selected by the server. */
export const AgreementEndResponseSchema = z.strictObject({ serviceEndsAt: z.iso.datetime() });
/** Children actually repaired by the administrative act. */
export const AgreementRealignResponseSchema = z.strictObject({
    realigned: z.array(
        z.strictObject({
            childId: z.uuid(),
            from: AdminSubscriptionStatusSchema,
            to: AdminSubscriptionStatusSchema
        })
    )
});
/** One-time link issuance result; never store it in query or mutation data. */
export const AgreementIssueLinkResponseSchema = z.strictObject({
    url: z.url(),
    expiresAt: z.iso.datetime(),
    locale: z.enum(['es', 'en', 'pt'])
});
/** A claim invitation was accepted, including quiet-period deduplication. */
export const AgreementClaimLinkResponseSchema = z.strictObject({ accepted: z.boolean() });
