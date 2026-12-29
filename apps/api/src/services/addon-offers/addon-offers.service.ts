import {
    addonInstances,
    addonProducts,
    addons,
    addonVersionEntitlements,
    addonVersionLimits,
    getDb,
    planCatalogModel
} from '@repo/db';
import type { AddonOffersResponse } from '@repo/schemas';
import { AddonOffersResponseSchema, type VerticalEnum } from '@repo/schemas';
import {
    findIncludesAddonsAnchor,
    findLiveAgreementVerticals,
    hasPurchaseTitle
} from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { buildAddonEligibility, readOwnerCoveredVerticals } from '../../utils/addon-eligibility';
import { apiLogger } from '../../utils/logger';

/**
 * HOS-2292: whether the owner is eligible to buy this addon in at least one of the verticals
 * that matter to them. Fails OPEN: an eligibility read error keeps the offer visible, because the
 * server-side purchase rejection is the real control and the offer filter is only a courtesy.
 *
 * HOS-3208: «the verticals that matter» are the compatible ones where the owner is currently
 * COVERED (`billing.coverage`: any live title, so a paying plan, grace period, scheduled
 * cancellation, Hospeda trial or live permanent grant). Eligibility in a vertical with no
 * coverage says nothing about what the owner can buy (an experiences Premium owner is «eligible»
 * in accommodation because they have no accommodation plan), and in a covered vertical «the plan
 * already grants it» must hide the offer. With no covered vertical, all compatible ones are
 * judged, so the offer still points an uncovered owner at the plans. This is deliberately NOT the
 * purchase's «title» (a paying principal or live grant anchor, `resolvePurchaseTitle`): the
 * purchase decides whether buying is possible, this filter hides add-ons that would be redundant.
 * A failed coverage read also falls back to judging all compatible verticals (and warns).
 *
 * HOS-3221: every judged vertical is read (no short circuit), so the ones the purchase would
 * refuse as `ALREADY_GRANTED` are reported and the screen can disable their destinations.
 */
async function judgeOwnerVerticals(input: {
    readonly ownerId: string;
    readonly addonVersionId: string;
    readonly compatibleVerticals: readonly string[];
    readonly addonEligibility: ReturnType<typeof buildAddonEligibility>;
}): Promise<{ readonly eligible: boolean; readonly alreadyGrantedVerticals: string[] }> {
    let verticals: readonly string[] = input.compatibleVerticals;
    try {
        const covered = await readOwnerCoveredVerticals({
            userId: input.ownerId,
            verticals: input.compatibleVerticals
        });
        if (covered.length > 0) verticals = covered;
    } catch (error) {
        apiLogger.warn(
            {
                ownerId: input.ownerId,
                error: error instanceof Error ? error.message : String(error)
            },
            'addon-offers: coverage read failed; judging every compatible vertical'
        );
    }
    let eligible = false;
    const alreadyGrantedVerticals: string[] = [];
    for (const vertical of verticals) {
        try {
            const answer = await input.addonEligibility({
                userId: input.ownerId,
                addonVersionId: input.addonVersionId,
                vertical: vertical as VerticalEnum
            });
            if (answer.eligible) eligible = true;
            else if (answer.reason === 'ALREADY_GRANTED') alreadyGrantedVerticals.push(vertical);
        } catch (error) {
            apiLogger.warn(
                {
                    ownerId: input.ownerId,
                    addonVersionId: input.addonVersionId,
                    vertical,
                    error: error instanceof Error ? error.message : String(error)
                },
                'addon-offers: eligibility read failed; keeping the offer'
            );
            eligible = true;
        }
    }
    return { eligible, alreadyGrantedVerticals };
}

/**
 * HOS-3000: whether the owner holds a live instance of this add-on. The «plan already grants
 * it» check reads the owner's EFFECTIVE set, which includes what the add-on itself grants, so
 * an owner who bought an entitlement-only add-on always «has the key» and the offer vanished
 * from the store the moment the purchase went live (and came back after the withdrawal). An
 * add-on the owner holds is never hidden: the store shows it as active.
 */
async function ownerHoldsActiveInstance(input: {
    readonly tx: Pick<ReturnType<typeof getDb>, 'select'>;
    readonly ownerId: string;
    readonly addonId: string;
}): Promise<boolean> {
    const { tx, ownerId, addonId } = input;
    const held = await tx
        .select({ id: addonInstances.id })
        .from(addonInstances)
        .innerJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
        .where(
            and(
                eq(addonInstances.ownerId, ownerId),
                eq(addonInstances.status, 'ACTIVE'),
                eq(addonProducts.addonId, addonId)
            )
        )
        .limit(1);
    return held.length > 0;
}

/**
 * AC-7.11: the verticals an add-on can still be offered for once the ones covered by a live
 * agreement are left out. An account-wide add-on that lost one also needs a purchase title in
 * what remains, because the purchase would answer `AGREEMENT_ADDONS_NOT_AVAILABLE` without it.
 *
 * @returns The usable verticals, or `null` when the add-on must not be offered
 */
async function verticalsOutsideAgreements(input: {
    readonly tx: Parameters<typeof hasPurchaseTitle>[0]['tx'];
    readonly ownerId: string;
    readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
    readonly compatibleVerticals: readonly string[];
    readonly agreementVerticals: readonly string[];
}): Promise<readonly string[] | null> {
    const { tx, ownerId, compatibleVerticals } = input;
    const usable = compatibleVerticals.filter(
        (vertical) => !input.agreementVerticals.includes(vertical)
    );
    if (usable.length === compatibleVerticals.length) return usable;
    if (usable.length === 0) return null;
    if (input.scopeType !== 'USER') return usable;
    for (const vertical of usable) {
        if (await hasPurchaseTitle({ tx, ownerId, vertical })) return usable;
    }
    return null;
}

/** Reads saleable products, their verticals policy and the owner's free grant options in one snapshot. */
export async function readAddonOffers(input: {
    readonly ownerId: string;
}): Promise<AddonOffersResponse> {
    const { ownerId } = z.strictObject({ ownerId: z.uuid() }).parse(input);
    const addonEligibility = buildAddonEligibility();
    return getDb().transaction(async (tx) => {
        const rows = await tx
            .select({
                productId: addonProducts.id,
                addonVersionId: addonProducts.versionId,
                addonId: addonProducts.addonId,
                slug: addons.slug,
                name: addons.name,
                description: addons.description,
                chargeKind: addonProducts.chargeKind,
                cycle: addonProducts.cycle,
                price: addonProducts.price,
                currency: addonProducts.currency,
                compatibleVerticals: addonProducts.compatibleVerticals
            })
            .from(addonProducts)
            .innerJoin(addons, eq(addons.id, addonProducts.addonId))
            .where(isNull(addonProducts.retiredAt))
            .orderBy(asc(addons.name), asc(addonProducts.id));
        const versionIds = [...new Set(rows.map((row) => row.addonVersionId))];
        const entitlementRows =
            versionIds.length === 0
                ? []
                : await tx
                      .select({
                          addonVersionId: addonVersionEntitlements.addonVersionId,
                          key: addonVersionEntitlements.key
                      })
                      .from(addonVersionEntitlements)
                      .where(inArray(addonVersionEntitlements.addonVersionId, versionIds));
        const limitRows =
            versionIds.length === 0
                ? []
                : await tx
                      .select({
                          addonVersionId: addonVersionLimits.addonVersionId,
                          key: addonVersionLimits.key
                      })
                      .from(addonVersionLimits)
                      .where(inArray(addonVersionLimits.addonVersionId, versionIds));
        const grantsByVersion = new Map<string, string[]>();
        for (const grant of [...entitlementRows, ...limitRows]) {
            const keys = grantsByVersion.get(grant.addonVersionId) ?? [];
            keys.push(grant.key);
            grantsByVersion.set(grant.addonVersionId, keys);
        }
        const reader = new Proxy(planCatalogModel, {
            get(target, property, receiver) {
                if (property === 'findAddonVersion')
                    return ({ id }: { readonly id: string }) => target.findAddonVersion({ id, tx });
                if (property === 'findAddonVersionEffects')
                    return ({ id }: { readonly id: string }) =>
                        target.findAddonVersionEffects({ id, tx });
                return Reflect.get(target, property, receiver);
            }
        });
        const addonPolicy = createPlanCatalogInverse({ reader }).addonPolicy;
        const verticals = [...new Set(rows.flatMap((row) => row.compatibleVerticals))];
        const freeVerticals = new Set<string>();
        for (const vertical of verticals) {
            const anchor = await findIncludesAddonsAnchor({ tx, userId: ownerId, vertical });
            if (anchor) freeVerticals.add(vertical);
        }
        const agreementVerticals = await findLiveAgreementVerticals({ userId: ownerId, tx });
        const items = [];
        for (const row of rows) {
            const policy = await addonPolicy({ addonVersionId: row.addonVersionId });
            if (policy.addonId !== row.addonId)
                throw new Error('Addon product and policy addon disagree');
            const compatibleVerticals = await verticalsOutsideAgreements({
                tx,
                ownerId,
                scopeType: policy.scopeType,
                compatibleVerticals: row.compatibleVerticals,
                agreementVerticals
            });
            if (compatibleVerticals === null) continue;
            const { eligible, alreadyGrantedVerticals } = await judgeOwnerVerticals({
                ownerId,
                addonVersionId: row.addonVersionId,
                compatibleVerticals,
                addonEligibility
            });
            if (!eligible) {
                // HOS-3000: the plan check cannot tell the plan's key from the add-on's own.
                if (!(await ownerHoldsActiveInstance({ tx, ownerId, addonId: row.addonId })))
                    continue;
            }
            items.push({
                productId: row.productId,
                addonVersionId: row.addonVersionId,
                slug: row.slug,
                name: row.name,
                description: row.description,
                chargeKind: row.chargeKind,
                cycle: row.cycle,
                price: row.price,
                currency: row.currency,
                compatibleVerticals,
                grantedKeys: grantsByVersion.get(row.addonVersionId) ?? [],
                scopeType: policy.scopeType,
                validity: policy.validity,
                validityDays: policy.validityDays,
                freeUnderGrantVerticals: compatibleVerticals.filter((vertical) =>
                    freeVerticals.has(vertical)
                ),
                alreadyGrantedVerticals
            });
        }
        return AddonOffersResponseSchema.parse({ items });
    });
}
