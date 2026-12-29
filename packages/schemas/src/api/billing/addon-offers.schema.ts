import { z } from 'zod';

/** One saleable addon product with its current policy and the owner's free grant verticals. */
export const AddonOfferSchema = z.strictObject({
    productId: z.uuid(),
    addonVersionId: z.uuid(),
    /** Stable addon slug: the key web uses to look up the localized name and description. */
    slug: z.string().min(1),
    /** Catalog display name (fallback copy when a locale has none for the slug). */
    name: z.string(),
    description: z.string().nullable(),
    chargeKind: z.enum(['UNA_VEZ', 'PERIODICO']),
    cycle: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']).nullable(),
    price: z.int().positive(),
    currency: z.literal('ARS'),
    /** Verticals it can be bought for; the ones a live agreement covers are left out (HOS-3585). */
    compatibleVerticals: z.array(z.string()),
    /** Entitlement and limit keys granted by this immutable addon version. */
    grantedKeys: z.array(z.string()),
    scopeType: z.enum(['LISTING', 'VERTICAL_SUBSCRIPTION', 'USER']),
    validity: z.enum(['FIXED_DAYS', 'WHILE_SUBSCRIPTION_ALIVE']),
    validityDays: z.int().positive().nullable(),
    freeUnderGrantVerticals: z.array(z.string()),
    /**
     * HOS-3221: compatible verticals where the purchase would be refused as `ALREADY_GRANTED`
     * (the owner's plan already includes what this addon grants). A destination of one of these
     * verticals cannot be chosen.
     */
    alreadyGrantedVerticals: z.array(z.string())
});

/** Protected owner's saleable addon offers. */
export const AddonOffersResponseSchema = z.strictObject({ items: z.array(AddonOfferSchema) });
/** Parsed response for the addon purchase screen. */
export type AddonOffersResponse = z.infer<typeof AddonOffersResponseSchema>;
