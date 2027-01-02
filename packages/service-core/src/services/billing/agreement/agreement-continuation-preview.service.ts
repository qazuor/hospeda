/**
 * What the owner gives up by continuing without their offered agreement (HOS-4550, AC-19.6). It
 * lists the offer's own content, only consequences that are certain, and a price claim only when a
 * complete public quote backs it (HOS-4561).
 *
 * @module services/billing/agreement/agreement-continuation-preview.service
 */
import {
    agreementModel,
    agreementResponseStates,
    agreements,
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNotNull,
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type AgreementContinuationPreview,
    AgreementContinuationPreviewSchema
} from '@repo/schemas';
import { getLocalDateString, MARKET_TIMEZONE } from '@repo/utils';
import { agreementResponseClosing } from './agreement-customer-response.ts';
import { agreementNotFound, agreementVersionNotOffered } from './agreement-errors.ts';
import { quoteAgreementPublicComparison } from './agreement-public-price-comparison.ts';
import { agreementOfferExpired, isAgreementOfferExpired } from './agreement-response-window.ts';

const logger = createLogger('agreement-continuation-preview');

/** Whether the customer's own subscriptions are already charged on different days. */
async function datesKnownToDiffer(tx: DrizzleClient, userId: string): Promise<boolean> {
    const rows = await tx
        .select({ nextChargeAt: subscriptions.nextChargeAt })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, userId),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES]),
                isNotNull(subscriptions.nextChargeAt)
            )
        );
    const days = rows.flatMap(({ nextChargeAt }) =>
        nextChargeAt
            ? [getLocalDateString({ instant: nextChargeAt, timeZone: MARKET_TIMEZONE })]
            : []
    );
    return new Set(days).size > 1;
}

/**
 * Previews "continue without an agreement" for the offered version.
 *
 * @param input - The owner, the agreement, the version on screen and the clock
 * @returns The offer's content, the certain consequences and the public price comparison, if any
 * @throws {ServiceError} 404 foreign or unknown; 409 `AGREEMENT_VERSION_NOT_OFFERED` for a stale
 *   or closed version, `AGREEMENT_RESPONSE_CLOSING` while its exit is pending and
 *   `AGREEMENT_OFFER_EXPIRED`
 */
export async function readAgreementContinuationPreview(input: {
    readonly userId: string;
    readonly agreementId: string;
    readonly versionId: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}): Promise<AgreementContinuationPreview> {
    const { userId, agreementId, versionId, now } = input;
    const tx = input.tx ?? getDb();
    const [owned] = await tx
        .select({ id: agreements.id })
        .from(agreements)
        .where(and(eq(agreements.id, agreementId), eq(agreements.customerUserId, userId)));
    if (!owned) throw agreementNotFound();
    const terms = await agreementModel.findVersionWithLines({ tx, versionId });
    if (!terms || terms.agreement.id !== agreementId) throw agreementVersionNotOffered();
    const [state] = await tx
        .select()
        .from(agreementResponseStates)
        .where(eq(agreementResponseStates.agreementVersionId, versionId));
    if (state?.exitRequestedAt && !state.exitCompletedAt) throw agreementResponseClosing();
    if (
        terms.agreement.status !== 'OFFERED' ||
        terms.version.status !== 'OFFERED' ||
        terms.version.changeKind !== 'INITIAL'
    )
        throw agreementVersionNotOffered();
    if (await isAgreementOfferExpired({ tx, versionId, now })) throw agreementOfferExpired();

    const complements = await agreementModel.findComplements({
        tx,
        planVersionIds: terms.lines.map(({ planVersionId }) => planVersionId)
    });
    return AgreementContinuationPreviewSchema.parse({
        versionId,
        itemsForgone: {
            lines: terms.lines.map(({ vertical, planName, planVersionId }) => ({
                vertical,
                planName,
                complements: complements
                    .filter((row) => row.planVersionId === planVersionId)
                    .map(({ slug, name, quantity }) => ({ slug, name, quantity }))
            })),
            items: terms.items.map(({ text }) => text)
        },
        billingConsequences: [
            'SEPARATE_SUBSCRIPTIONS',
            'PUBLIC_PRICES_APPLY',
            (await datesKnownToDiffer(tx, userId))
                ? 'BILLING_DATES_DIFFER'
                : 'BILLING_DATES_MAY_DIFFER'
        ],
        comparison: await quoteAgreementPublicComparison({
            tx,
            lines: terms.lines,
            items: terms.items,
            amountMinor: terms.version.amountMinor,
            currency: terms.version.currency,
            cycle: terms.version.cycle
        }).catch((error: unknown) => {
            // The quote is an extra: failing to price it must not stop the customer leaving.
            logger.warn(
                { agreementId, versionId, error: String(error) },
                'Agreement public price comparison failed'
            );
            return null;
        })
    });
}
