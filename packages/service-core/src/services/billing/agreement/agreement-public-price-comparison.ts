/**
 * The public quote an offered agreement can be compared with (HOS-4561, AC-19.6).
 *
 * A quote exists only when everything in the offer has a public equivalent on sale today: for
 * every vertical, the public plan its private one was derived from, with exactly the same
 * entitlements and limits and a price in the offer's currency and cycle; for every complement, the
 * same add-on version sold as a recurring product in that cycle. Anything else (a free item, a
 * benefit the public plan does not match, a missing price) leaves the offer without a quote: a
 * price the customer could not actually buy would be an invented disadvantage.
 *
 * @module services/billing/agreement/agreement-public-price-comparison
 */
import {
    addonProducts,
    and,
    billingOptions,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    planCatalogModel,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    privatePlanComplements
} from '@repo/db';
import { type AgreementContinuationPreview, VerticalEnum } from '@repo/schemas';

/** The offered terms to quote. */
export interface AgreementQuoteInput {
    readonly tx: DrizzleClient;
    readonly lines: readonly { readonly vertical: string; readonly planVersionId: string }[];
    /** Free items of the offer; none of them has a public price. */
    readonly items: readonly unknown[];
    readonly amountMinor: number;
    readonly currency: string;
    readonly cycle: string;
}

/** What one plan version grants, in a form two versions can be compared by. */
async function benefitsOf(tx: DrizzleClient, planVersionId: string): Promise<string> {
    const [[version], entitlements, limits] = await Promise.all([
        tx
            .select({ inheritsTouristVip: planVersions.inheritsTouristVip })
            .from(planVersions)
            .where(eq(planVersions.id, planVersionId)),
        tx
            .select({
                key: planVersionEntitlements.key,
                quota: planVersionEntitlements.planQuota
            })
            .from(planVersionEntitlements)
            .where(eq(planVersionEntitlements.planVersionId, planVersionId)),
        tx
            .select({ key: planVersionLimits.key, value: planVersionLimits.value })
            .from(planVersionLimits)
            .where(eq(planVersionLimits.planVersionId, planVersionId))
    ]);
    return JSON.stringify([
        version?.inheritsTouristVip,
        entitlements.map(({ key, quota }) => `${key}:${quota}`).sort(),
        limits.map(({ key, value }) => `${key}:${value}`).sort()
    ]);
}

/** The public price of the equivalent of one agreement line, or `null` when there is none. */
async function quoteLine(
    input: AgreementQuoteInput,
    line: AgreementQuoteInput['lines'][number]
): Promise<{ readonly amount: number; readonly inheritsTouristVip: boolean } | null> {
    const { tx, cycle } = input;
    const [origin] = await tx
        .select({ planId: plans.originPlanId })
        .from(planVersions)
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(eq(planVersions.id, line.planVersionId));
    const onSale = await planCatalogModel.findSellableCurrentVersions({
        vertical: line.vertical,
        tx
    });
    const equivalent = onSale.find(({ planId }) => planId === origin?.planId);
    if (!equivalent) return null;
    const [own, published] = await Promise.all([
        benefitsOf(tx, line.planVersionId),
        benefitsOf(tx, equivalent.id)
    ]);
    if (own !== published) return null;
    const [option] = await tx
        .select()
        .from(billingOptions)
        .where(
            and(eq(billingOptions.planVersionId, equivalent.id), eq(billingOptions.cycle, cycle))
        );
    // Every public price is ARS (a CHECK of the table); the offer is guarded to ARS below.
    if (!option) return null;

    let amount = option.amount;
    const complements = await tx
        .select()
        .from(privatePlanComplements)
        .where(eq(privatePlanComplements.planVersionId, line.planVersionId));
    const products = complements.length
        ? await tx
              .select()
              .from(addonProducts)
              .where(
                  and(
                      inArray(
                          addonProducts.versionId,
                          complements.map(({ addonVersionId }) => addonVersionId)
                      ),
                      eq(addonProducts.chargeKind, 'PERIODICO'),
                      eq(addonProducts.cycle, cycle),
                      isNull(addonProducts.retiredAt)
                  )
              )
        : [];
    for (const complement of complements) {
        const prices = products
            .filter(
                (product) =>
                    product.versionId === complement.addonVersionId &&
                    product.compatibleVerticals.includes(line.vertical)
            )
            .map(({ price }) => price);
        if (prices.length === 0) return null;
        amount += Math.min(...prices) * complement.quantity;
    }
    const [version] = await tx
        .select({ inheritsTouristVip: planVersions.inheritsTouristVip })
        .from(planVersions)
        .where(eq(planVersions.id, equivalent.id));
    return { amount, inheritsTouristVip: version?.inheritsTouristVip === true };
}

/**
 * How much more the public plans cost than the offered agreement, per cycle.
 *
 * @param input - The offered terms and the client to read with
 * @returns The difference, or `null` when there is no complete quote or it is not strictly greater
 */
export async function quoteAgreementPublicComparison(
    input: AgreementQuoteInput
): Promise<AgreementContinuationPreview['comparison']> {
    const { lines, items, amountMinor, currency, cycle } = input;
    if (items.length > 0 || lines.length === 0) return null;
    if (currency !== 'ARS' || (cycle !== 'monthly' && cycle !== 'annual')) return null;
    let total = 0;
    let inheritsTouristVip = false;
    for (const line of lines) {
        const quote = await quoteLine(input, line);
        if (!quote) return null;
        total += quote.amount;
        inheritsTouristVip ||= quote.inheritsTouristVip;
    }
    // A public plan that already includes tourist VIP would make a tourist line a double count.
    if (inheritsTouristVip && lines.some(({ vertical }) => vertical === VerticalEnum.TOURIST))
        return null;
    return total > amountMinor ? { differenceMinor: total - amountMinor, currency, cycle } : null;
}
