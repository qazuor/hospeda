import { addonProducts, addonVersionEntitlements, addonVersionLimits, getDb } from '@repo/db';
import { and, eq, gt, isNull } from 'drizzle-orm';

/**
 * HOS-3121: the entitlement keys a vertical's owner can buy through a PRICED, live add-on.
 *
 * The public plan table says «con complemento» for an entitlement a plan does not include only
 * when this list names it, so the claim comes from the catalog (`addon_product` rows that are
 * not retired and carry a positive price, compatible with the vertical) and never from a map in
 * code. An add-on shipped without a product row (not yet priced) contributes nothing.
 *
 * @param args - `{ vertical }`, the catalog vertical being read.
 * @returns The distinct, sorted entitlement keys sold by a priced add-on in that vertical.
 */
export async function readPricedAddonEntitlements(args: {
    readonly vertical: string;
}): Promise<string[]> {
    const rows = await getDb()
        .select({
            key: addonVersionEntitlements.key,
            compatibleVerticals: addonProducts.compatibleVerticals
        })
        .from(addonProducts)
        .innerJoin(
            addonVersionEntitlements,
            eq(addonVersionEntitlements.addonVersionId, addonProducts.versionId)
        )
        .where(and(isNull(addonProducts.retiredAt), gt(addonProducts.price, 0)));
    return [
        ...new Set(
            rows
                .filter((row) => row.compatibleVerticals.includes(args.vertical))
                .map(({ key }) => key)
        )
    ].sort();
}

/**
 * HOS-3196: the limit keys a vertical's owner can raise through a PRICED, live add-on (for
 * example `extra-experience-departures-5` raising the departures cap).
 *
 * Same catalog rule as {@link readPricedAddonEntitlements}: live, priced, compatible with the
 * vertical, and never a map in code. The comparison table uses it to mention the add-on next to
 * the plan's own cap.
 *
 * @param args - `{ vertical }`, the catalog vertical being read.
 * @returns The distinct, sorted limit keys raised by a priced add-on in that vertical.
 */
export async function readPricedAddonLimits(args: {
    readonly vertical: string;
}): Promise<string[]> {
    const rows = await getDb()
        .select({
            key: addonVersionLimits.key,
            compatibleVerticals: addonProducts.compatibleVerticals
        })
        .from(addonProducts)
        .innerJoin(
            addonVersionLimits,
            eq(addonVersionLimits.addonVersionId, addonProducts.versionId)
        )
        .where(and(isNull(addonProducts.retiredAt), gt(addonProducts.price, 0)));
    return [
        ...new Set(
            rows
                .filter((row) => row.compatibleVerticals.includes(args.vertical))
                .map(({ key }) => key)
        )
    ].sort();
}

/**
 * HOS-3204: how much a PRICED, live add-on adds to each limit key, per vertical.
 *
 * Same catalog rule as {@link readPricedAddonLimits} (live, priced, compatible with the
 * vertical), and the amount is the `addon_version_limit.value` row, never a number in code.
 * When several add-ons raise the same limit the SMALLEST positive amount wins, because that is
 * the least a buyer gets from the cheapest step ("+N" is then never an overstatement). A limit
 * whose rows carry no positive amount is left out, so the table keeps its plain text. A limit
 * with more than one distinct amount is also listed, so the table can word it «Desde +N».
 *
 * @param args - `{ vertical }`, the catalog vertical being read.
 * @returns The smallest amount per limit key, plus the sorted keys with several amounts.
 */
export async function readPricedAddonLimitIncrements(args: { readonly vertical: string }): Promise<{
    addonLimitIncrements: Record<string, number>;
    addonLimitsWithSeveralIncrements: string[];
}> {
    const rows = await getDb()
        .select({
            key: addonVersionLimits.key,
            value: addonVersionLimits.value,
            compatibleVerticals: addonProducts.compatibleVerticals
        })
        .from(addonProducts)
        .innerJoin(
            addonVersionLimits,
            eq(addonVersionLimits.addonVersionId, addonProducts.versionId)
        )
        .where(and(isNull(addonProducts.retiredAt), gt(addonProducts.price, 0)));
    const increments: Record<string, number> = {};
    const several = new Set<string>();
    for (const row of rows) {
        if (!row.compatibleVerticals.includes(args.vertical) || row.value <= 0) continue;
        const current = increments[row.key];
        if (current !== undefined && row.value !== current) several.add(row.key);
        if (current === undefined || row.value < current) increments[row.key] = row.value;
    }
    return {
        addonLimitIncrements: increments,
        addonLimitsWithSeveralIncrements: [...several].sort()
    };
}
