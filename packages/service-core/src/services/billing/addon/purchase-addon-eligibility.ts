import type { AddonEligibilityReason } from '@repo/billing-verticals-contract';
import {
    addonProducts,
    and,
    type DrizzleClient,
    eq,
    type SelectAddonProduct,
    subscriptions
} from '@repo/db';
import type { VerticalEnum } from '@repo/schemas';
import { permanentGrantLiveAnchors } from '../grant/permanent-grant-live-anchors';
import { creditedPaymentsFromLedger } from '../payment/payment-ledger';
import { isPayingPrincipal } from '../subscription/paying-predecessor-successor';
import type { AddonScopeType } from './addon-orphanhood';
import { hasLiveTrial } from './live-trial-title';
import type { PurchaseAddonPorts } from './purchase-addon-ports';
import type { PurchaseAddonRefusalReason } from './purchase-addon-types';

/** A1's eligible billing vertical or a closed refusal. */
export type PurchaseTitleResult =
    | { readonly vertical: string }
    | {
          readonly reason: Extract<
              PurchaseAddonRefusalReason,
              'TARGET_NOT_FOUND' | 'NO_VALID_TITLE' | 'NOT_ELIGIBLE' | 'PRODUCT_NOT_FOUND'
          >;
          /** HOS-3195: why `addonEligibility` refused; present only with `NOT_ELIGIBLE`. */
          readonly eligibilityReason?: AddonEligibilityReason;
      };

async function hasTitle(
    input: {
        readonly tx: DrizzleClient;
        readonly ownerId: string;
        readonly vertical: string;
    },
    ports: PurchaseAddonPorts
): Promise<boolean> {
    const principals = await input.tx
        .select({ id: subscriptions.id, predecessorId: subscriptions.succeedsId })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.ownerId),
                eq(subscriptions.vertical, input.vertical),
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(subscriptions.status, 'ACTIVE')
            )
        );
    const payments = ports.payments ?? creditedPaymentsFromLedger;
    for (const principal of principals) {
        if (await isPayingPrincipal({ principal, payments, tx: input.tx })) return true;
    }
    // HOS-3206: a running trial is a title too. A `VERTICAL_SUBSCRIPTION` purchase still needs
    // its subscription target, so this only reaches `LISTING` and `USER` add-ons.
    if (await hasLiveTrial({ tx: input.tx, userId: input.ownerId, vertical: input.vertical }))
        return true;
    return (ports.liveAnchors ?? permanentGrantLiveAnchors).hasLiveAnchor({
        userId: input.ownerId,
        vertical: input.vertical,
        tx: input.tx
    });
}

/** Validates the target through the same listing and principal guards used by A1. */
export async function resolvePurchaseTarget(
    input: {
        readonly tx: DrizzleClient;
        readonly ownerId: string;
        readonly product: SelectAddonProduct;
        readonly scopeType: AddonScopeType;
        readonly targetId: string | null;
    },
    ports: Pick<PurchaseAddonPorts, 'listing'>
): Promise<PurchaseTitleResult | { readonly vertical: null }> {
    const { tx, ownerId, product, scopeType, targetId } = input;
    let vertical: string | undefined;
    if (scopeType === 'LISTING') {
        if (!targetId) return { reason: 'TARGET_NOT_FOUND' };
        try {
            const listing = await ports.listing({ listingId: targetId });
            if (
                listing.ownerId !== ownerId ||
                !product.compatibleVerticals.includes(listing.vertical) ||
                !listing.acceptsFeature
            )
                return { reason: 'TARGET_NOT_FOUND' };
            vertical = listing.vertical;
        } catch (error) {
            if (error instanceof Error && error.name === 'ListingNotFoundError')
                return { reason: 'TARGET_NOT_FOUND' };
            throw error;
        }
    } else if (scopeType === 'VERTICAL_SUBSCRIPTION') {
        if (!targetId) return { reason: 'TARGET_NOT_FOUND' };
        const [target] = await tx
            .select({ vertical: subscriptions.vertical })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.id, targetId),
                    eq(subscriptions.userId, ownerId),
                    eq(subscriptions.class, 'PRINCIPAL')
                )
            )
            .limit(1);
        if (!target?.vertical || !product.compatibleVerticals.includes(target.vertical))
            return { reason: 'TARGET_NOT_FOUND' };
        vertical = target.vertical;
    } else {
        if (targetId !== null) return { reason: 'TARGET_NOT_FOUND' };
        return { vertical: null };
    }
    return { vertical };
}

/** Resolves the purchase target and a paying principal, running trial or live grant anchor. */
export async function resolvePurchaseTitle(
    input: {
        readonly tx: DrizzleClient;
        readonly ownerId: string;
        readonly product: SelectAddonProduct;
        readonly scopeType: AddonScopeType;
        readonly targetId: string | null;
    },
    ports: PurchaseAddonPorts
): Promise<PurchaseTitleResult> {
    const [saleability] = await input.tx
        .select({ retiredAt: addonProducts.retiredAt })
        .from(addonProducts)
        .where(eq(addonProducts.id, input.product.id))
        .for('share')
        .limit(1);
    if (!saleability || saleability.retiredAt !== null) return { reason: 'PRODUCT_NOT_FOUND' };
    const target = await resolvePurchaseTarget(input, ports);
    if ('reason' in target) return target;

    const decide = async (vertical: string) =>
        ports.addonEligibility({
            userId: input.ownerId,
            addonVersionId: input.product.versionId,
            vertical: vertical as VerticalEnum,
            // HOS-2669: a per-listing add-on is judged against the listing it is bought for.
            ...(input.scopeType === 'LISTING' && input.targetId
                ? { listingId: input.targetId }
                : {})
        });

    if (target.vertical === null) {
        let sawTitle = false;
        let firstRefusal: AddonEligibilityReason | undefined;
        for (const candidate of input.product.compatibleVerticals) {
            if (
                !(await hasTitle(
                    { tx: input.tx, ownerId: input.ownerId, vertical: candidate },
                    ports
                ))
            )
                continue;
            sawTitle = true;
            const decision = await decide(candidate);
            if (decision.eligible) return { vertical: candidate };
            firstRefusal ??= decision.reason;
        }
        if (!sawTitle) return { reason: 'NO_VALID_TITLE' };
        return firstRefusal === undefined
            ? { reason: 'NOT_ELIGIBLE' }
            : { reason: 'NOT_ELIGIBLE', eligibilityReason: firstRefusal };
    }
    if (
        await hasTitle({ tx: input.tx, ownerId: input.ownerId, vertical: target.vertical }, ports)
    ) {
        const decision = await decide(target.vertical);
        if (decision.eligible) return target;
        return { reason: 'NOT_ELIGIBLE', eligibilityReason: decision.reason };
    }
    return { reason: 'NO_VALID_TITLE' };
}
