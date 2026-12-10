import {
    addonProducts,
    addons,
    addonVersionEntitlements,
    addonVersionLimits,
    getDb,
    planCatalogModel
} from '@repo/db';
import type { AddonOffersResponse } from '@repo/schemas';
import { AddonOffersResponseSchema, VerticalEnum } from '@repo/schemas';
import { findIncludesAddonsAnchor } from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { ownerHasEntitlement } from '../../utils/listing-access/owner-has-entitlement';

/**
 * The scopes of a recurring entitlement-only add-on that a plan can make redundant: the own
 * video of one listing (HOS-2957) and the advanced statistics of every listing of a vertical
 * (HOS-2938). User-wide and global add-ons are never hidden here.
 */
const PLAN_REDUNDANT_SCOPES: ReadonlySet<string> = new Set(['LISTING', 'VERTICAL_SUBSCRIPTION']);

/**
 * HOS-2957, HOS-2938: whether the owner's plan already grants everything a recurring,
 * listing- or vertical-scoped, entitlement-only add-on would sell (the own-video upload: Pro
 * and Premium carry the key, Basico buys it; advanced statistics: Premium carries the key,
 * Basico and Pro buy it). Selling it again would charge for a right the owner already has.
 * Every other add-on shape (limit packs, one-time boosts) is never hidden here. Fails open: an
 * unknown vertical or an entitlement lookup error keeps the offer visible, so the owner is
 * never locked out of a purchase by a broken read.
 */
async function planAlreadyGrantsOffer(input: {
    readonly ownerId: string;
    readonly chargeKind: string;
    readonly scopeType: string;
    readonly entitlementKeys: readonly string[];
    readonly limitCount: number;
    readonly compatibleVerticals: readonly string[];
}): Promise<boolean> {
    const { ownerId, chargeKind, scopeType, entitlementKeys, limitCount } = input;
    if (chargeKind !== 'PERIODICO' || !PLAN_REDUNDANT_SCOPES.has(scopeType)) return false;
    if (entitlementKeys.length === 0 || limitCount > 0) return false;
    const verticals = input.compatibleVerticals.flatMap((vertical) => {
        const known = Object.values(VerticalEnum).find((value) => value === vertical);
        return known ? [known] : [];
    });
    if (verticals.length === 0 || verticals.length !== input.compatibleVerticals.length)
        return false;
    for (const vertical of verticals) {
        for (const key of entitlementKeys) {
            if (!(await ownerHasEntitlement({ ownerId, vertical, key })).has) return false;
        }
    }
    return true;
}

/** Reads saleable products, their verticals policy and the owner's free grant options in one snapshot. */
export async function readAddonOffers(input: {
    readonly ownerId: string;
}): Promise<AddonOffersResponse> {
    const { ownerId } = z.strictObject({ ownerId: z.uuid() }).parse(input);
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
        const entitlementKeysByVersion = new Map<string, string[]>();
        for (const grant of entitlementRows) {
            const keys = entitlementKeysByVersion.get(grant.addonVersionId) ?? [];
            keys.push(grant.key);
            entitlementKeysByVersion.set(grant.addonVersionId, keys);
        }
        const limitCountByVersion = new Map<string, number>();
        for (const grant of limitRows) {
            limitCountByVersion.set(
                grant.addonVersionId,
                (limitCountByVersion.get(grant.addonVersionId) ?? 0) + 1
            );
        }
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
        const items = [];
        for (const row of rows) {
            const policy = await addonPolicy({ addonVersionId: row.addonVersionId });
            if (policy.addonId !== row.addonId)
                throw new Error('Addon product and policy addon disagree');
            if (
                await planAlreadyGrantsOffer({
                    ownerId,
                    chargeKind: row.chargeKind,
                    scopeType: policy.scopeType,
                    entitlementKeys: entitlementKeysByVersion.get(row.addonVersionId) ?? [],
                    limitCount: limitCountByVersion.get(row.addonVersionId) ?? 0,
                    compatibleVerticals: row.compatibleVerticals
                })
            )
                continue;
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
