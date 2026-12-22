import {
    addonInstances,
    addonProducts,
    addons,
    addonVersionEntitlements,
    addonVersionLimits,
    getDb,
    permanentGrants,
    permanentGrantVerticals,
    planCatalogModel,
    subscriptions
} from '@repo/db';
import type { AddonOffersResponse } from '@repo/schemas';
import { AddonOffersResponseSchema, type VerticalEnum } from '@repo/schemas';
import { findIncludesAddonsAnchor } from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { buildAddonEligibility } from '../../utils/addon-eligibility';
import { apiLogger } from '../../utils/logger';

/**
 * HOS-3208: the verticals where the owner holds a title the add-on can hang on: an ACTIVE
 * principal subscription or a live permanent grant. Eligibility in a vertical the owner has no
 * title in says nothing about what they can buy (an experiences Premium owner is «eligible» in
 * accommodation because they have no accommodation plan), so the offer filter reads only
 * these. Same two anchors the purchase uses to find the owner's title.
 */
async function ownerTitledVerticals(input: {
    readonly tx: Pick<ReturnType<typeof getDb>, 'select'>;
    readonly ownerId: string;
}): Promise<ReadonlySet<string>> {
    const { tx, ownerId } = input;
    const principals = await tx
        .select({ vertical: subscriptions.vertical })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, ownerId),
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(subscriptions.status, 'ACTIVE')
            )
        );
    const grants = await tx
        .select({ vertical: permanentGrantVerticals.vertical })
        .from(permanentGrantVerticals)
        .innerJoin(
            permanentGrants,
            eq(permanentGrants.id, permanentGrantVerticals.permanentGrantId)
        )
        .where(
            and(eq(permanentGrants.beneficiaryUserId, ownerId), isNull(permanentGrants.revokedAt))
        );
    return new Set(
        [...principals, ...grants].flatMap((row) => (row.vertical ? [row.vertical] : []))
    );
}

/**
 * HOS-2292: whether the owner is eligible to buy this addon in at least one of its
 * compatible verticals (HOS-3208: among those where they hold a title; with none, all of
 * them, so the offer still points an untitled owner at the plans). Fails OPEN: an eligibility read error keeps the offer visible,
 * because the server-side purchase rejection is the real control and the offer filter is
 * only a courtesy.
 */
async function ownerEligibleInSomeVertical(input: {
    readonly ownerId: string;
    readonly addonVersionId: string;
    readonly compatibleVerticals: readonly string[];
    readonly addonEligibility: ReturnType<typeof buildAddonEligibility>;
    readonly titledVerticals: () => Promise<ReadonlySet<string>>;
}): Promise<boolean> {
    const titled = await input.titledVerticals();
    const owned = input.compatibleVerticals.filter((vertical) => titled.has(vertical));
    for (const vertical of owned.length > 0 ? owned : input.compatibleVerticals) {
        try {
            const answer = await input.addonEligibility({
                userId: input.ownerId,
                addonVersionId: input.addonVersionId,
                vertical: vertical as VerticalEnum
            });
            if (answer.eligible) return true;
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
            return true;
        }
    }
    return false;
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
        let titled: Promise<ReadonlySet<string>> | undefined;
        const titledVerticals = () => {
            titled ??= ownerTitledVerticals({ tx, ownerId });
            return titled;
        };
        const items = [];
        for (const row of rows) {
            const policy = await addonPolicy({ addonVersionId: row.addonVersionId });
            if (policy.addonId !== row.addonId)
                throw new Error('Addon product and policy addon disagree');
            if (
                !(await ownerEligibleInSomeVertical({
                    ownerId,
                    addonVersionId: row.addonVersionId,
                    compatibleVerticals: row.compatibleVerticals,
                    addonEligibility,
                    titledVerticals
                }))
            ) {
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
                compatibleVerticals: row.compatibleVerticals,
                grantedKeys: grantsByVersion.get(row.addonVersionId) ?? [],
                scopeType: policy.scopeType,
                validity: policy.validity,
                validityDays: policy.validityDays,
                freeUnderGrantVerticals: row.compatibleVerticals.filter((vertical) =>
                    freeVerticals.has(vertical)
                )
            });
        }
        return AddonOffersResponseSchema.parse({ items });
    });
}
