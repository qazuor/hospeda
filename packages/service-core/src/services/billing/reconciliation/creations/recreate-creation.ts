import type { Clock } from '@repo/billing-verticals-contract';
import {
    agreementModel,
    creationSweepModel,
    type DrizzleClient,
    eq,
    getDb,
    partnerApplicationModel,
    type SelectSubscription,
    subscriptions
} from '@repo/db';
import type { PaymentProvider } from '@repo/payments';
import { abandonPendingAgreementPayer } from '../../agreement/abandon-pending-agreement-payer.js';
import { lockAgreementScopeForPayer } from '../../agreement/agreement-scope-lock.js';
import { buildProviderReason } from '../../plan-display-name.js';
import { buildAgreementReturnUrl } from '../../subscription/authorization-return-url.js';
import { authorizePendingSubscription } from '../../subscription/start-subscription.service.js';

/** What the sweep may do with a pending row whose creation is missing at the provider. */
export type RecreationClaim =
    /** `key` is persisted: create the checkout with it. */
    | { readonly status: 'MINTED'; readonly key: string }
    /** Another writer moved the row or its creation since the sweep read them. */
    | { readonly status: 'RACED' }
    /** An agreement payer whose offer is no longer open: it was abandoned instead. */
    | { readonly status: 'OFFER_CLOSED' };

/** Whether the payer's own version and its agreement are both still `OFFERED`. */
async function isOfferOpen(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
}): Promise<boolean> {
    const [payer] = await input.tx
        .select({ versionId: subscriptions.agreementVersionId })
        .from(subscriptions)
        .where(eq(subscriptions.id, input.payerSubscriptionId));
    if (!payer?.versionId) throw new Error('Agreement payer has no version');
    const terms = await agreementModel.findVersionWithLines({
        versionId: payer.versionId,
        tx: input.tx
    });
    return terms?.version.status === 'OFFERED' && terms.agreement.status === 'OFFERED';
}

/**
 * Decides, in one transaction, whether the sweep may re-create an agreement payer's checkout
 * (HOS-3361, "Class gates that must admit the payer"). It re-reads the offer under the
 * agreement -> version locks: an open offer mints the creation key, a closed one abandons the
 * payer with its children (S43) and mints nothing.
 *
 * It makes no provider call: the caller creates the checkout after this commits. Once the key is
 * committed the offer cannot be withdrawn or replaced until that creation is answered, because
 * both acts refuse while the payer's newest key is incomplete (AC-8.6, branch 1).
 *
 * @param input.subscriptionId - The `ACUERDO` payer
 * @param input.expectedNewestKey - The newest creation key the sweep decided on
 * @param input.now - The act's instant
 */
async function claimAgreementRecreation(input: {
    readonly subscriptionId: string;
    readonly expectedNewestKey: string | null;
    readonly now: Date;
}): Promise<RecreationClaim> {
    const { subscriptionId, expectedNewestKey, now } = input;
    return getDb().transaction(async (tx) => {
        const scope = await lockAgreementScopeForPayer({ tx, payerSubscriptionId: subscriptionId });
        if (!scope) throw new Error('Only an agreement payer is re-created through this act');
        if (await isOfferOpen({ tx, payerSubscriptionId: subscriptionId })) {
            const minted = await creationSweepModel.mintCreateKeyIfUnlinked({
                subscriptionId,
                createdAt: now,
                expectedNewestKey,
                tx
            });
            return minted ? { status: 'MINTED', key: minted.key } : { status: 'RACED' };
        }
        const unchanged = await creationSweepModel.lockUnlinkedCreation({
            subscriptionId,
            expectedNewestKey,
            tx
        });
        if (!unchanged) return { status: 'RACED' };
        await abandonPendingAgreementPayer({
            tx,
            payer: { id: subscriptionId },
            onMismatch: 'MARK',
            now
        });
        return { status: 'OFFER_CLOSED' };
    });
}

/**
 * Re-creates an agreement payer's checkout with a key {@link claimAgreementRecreation} minted. The
 * terms and the reason come from the immutable version, no first charge date is sent (EX-38),
 * and the return URL is the agreement result screen in the account locale: the sweep cannot
 * know whether the payer came from a link.
 */
async function authorizeAgreementRecreation(input: {
    readonly subscription: SelectSubscription;
    readonly idempotencyKey: string;
    readonly payerEmail: string;
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly siteUrl: string;
}): Promise<void> {
    const { subscription, idempotencyKey } = input;
    if (!subscription.userId) throw new Error('Agreement payer has no user');
    const lang = await partnerApplicationModel.readAccountLocaleByUserId({
        tx: getDb(),
        userId: subscription.userId
    });
    await authorizePendingSubscription({
        pending: { subscription, idempotencyKey },
        provider: input.provider,
        clock: input.clock,
        returnUrl: input.siteUrl,
        returnUrlBuilder: ({ siteUrl }) => buildAgreementReturnUrl({ siteUrl, lang }),
        payerEmail: input.payerEmail
    });
}

/**
 * Mints the key of a re-creation, committed before any provider call. Every row is rechecked
 * under its lock (still pending, unlinked, same newest key); an agreement payer also needs its
 * offer open.
 *
 * @param input.subscription - The pending row the sweep read
 * @param input.expectedNewestKey - The newest creation key the sweep decided on (HOS-2726)
 * @param input.now - The act's instant
 */
export async function claimRecreation(input: {
    readonly subscription: SelectSubscription;
    readonly expectedNewestKey: string | null;
    readonly now: Date;
}): Promise<RecreationClaim> {
    const { subscription, expectedNewestKey, now } = input;
    if (subscription.class === 'ACUERDO')
        return claimAgreementRecreation({
            subscriptionId: subscription.id,
            expectedNewestKey,
            now
        });
    const minted = await creationSweepModel.mintCreateKeyIfUnlinked({
        subscriptionId: subscription.id,
        createdAt: now,
        expectedNewestKey
    });
    return minted ? { status: 'MINTED', key: minted.key } : { status: 'RACED' };
}

/** Re-creates the checkout at the provider with the key {@link claimRecreation} committed. */
export async function authorizeRecreation(input: {
    readonly subscription: SelectSubscription;
    readonly plan: { readonly slug: string | null; readonly name: string | null };
    readonly idempotencyKey: string;
    readonly payerEmail: string;
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly siteUrl: string;
}): Promise<void> {
    const { subscription, plan } = input;
    if (subscription.class === 'ACUERDO') return authorizeAgreementRecreation(input);
    if (!plan.slug || !plan.name) throw new Error('Principal creation has no plan identity');
    await authorizePendingSubscription({
        pending: { subscription, idempotencyKey: input.idempotencyKey },
        provider: input.provider,
        clock: input.clock,
        reason: await buildProviderReason({
            vertical: subscription.vertical ?? '',
            plan: { slug: plan.slug, name: plan.name }
        }),
        returnUrl: input.siteUrl,
        payerEmail: input.payerEmail,
        firstChargeAt: subscription.firstChargeAt?.toISOString()
    });
}
