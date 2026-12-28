import { z } from 'zod';

/** Optional listing filter for an owner's live recurring addons. */
export const OwnerRecurringAddonsQuerySchema = z.object({
    listingId: z.uuid().optional()
});

/** One live recurring addon owned by the requesting actor. */
export const OwnerRecurringAddonSchema = z.object({
    addonInstanceId: z.uuid(),
    /** Stable catalog key used to resolve the addon's localized display name. */
    slug: z.string().min(1),
    name: z.string().min(1),
    chargeKind: z.literal('PERIODICO'),
    cycle: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']),
    price: z.number().int().positive(),
    currency: z.literal('ARS'),
    status: z.enum(['PENDING_AUTHORIZATION', 'ACTIVE']),
    targetId: z.uuid().nullable(),
    targetName: z.string().nullable(),
    /**
     * What the add-on attaches to (HOS-2988); drives the "how it applies" badge. Optional on the
     * wire so a web build that reads an API from before this field keeps working (deploy order).
     */
    scopeType: z.enum(['LISTING', 'VERTICAL_SUBSCRIPTION', 'USER']).optional(),
    /** Verticals the add-on applies to; empty for an orphaned listing add-on that fits several. */
    verticals: z.array(z.string().min(1)).optional(),
    /** ISO date of the next charge of the add-on's own subscription; `null`/absent when unknown. */
    nextRenewalAt: z.iso.datetime().nullable().optional()
});

/** One active one-time boost owned by the requesting actor: it ends on its own, never renews. */
export const OwnerActiveBoostSchema = z.object({
    addonInstanceId: z.uuid(),
    /** Stable catalog key used to resolve the addon's localized display name. */
    slug: z.string().min(1),
    name: z.string().min(1),
    targetName: z.string().nullable(),
    scopeType: z.enum(['LISTING', 'VERTICAL_SUBSCRIPTION', 'USER']),
    verticals: z.array(z.string().min(1)),
    /** ISO date the boost ends; `null` when no end is written. */
    endsAt: z.iso.datetime().nullable()
});

/** Response for the owner recurring addon list. */
export const OwnerRecurringAddonsResponseSchema = z.object({
    items: z.array(OwnerRecurringAddonSchema),
    /** Active one-time boosts. Optional on the wire (deploy order). */
    boosts: z.array(OwnerActiveBoostSchema).optional()
});

/** UUID path parameter for withdrawing one addon instance. */
export const AddonWithdrawalParamsSchema = z.object({ instanceId: z.uuid() });

/** Result of an owner's addon withdrawal. */
export const AddonWithdrawalResponseSchema = z.object({
    instanceId: z.uuid(),
    status: z.literal('CANCELLED'),
    providerCall: z.enum(['SENT', 'NOT_NEEDED', 'NOTICE_PENDING', 'FAILED'])
});

/** Why an add-on pack no longer helps its owner (HOS-3205). */
export const RedundantAddonReasonSchema = z.enum(['PLAN_COVERS', 'RUBRO_UNUSED']);

/** One live add-on pack that no longer helps the owner, with the reason. */
export const OwnerRedundantAddonSchema = z.object({
    addonInstanceId: z.uuid(),
    /** Stable catalog key used to resolve the addon's localized display name. */
    slug: z.string().min(1),
    name: z.string().min(1),
    targetName: z.string().nullable(),
    reason: RedundantAddonReasonSchema
});

/** Response for the owner's redundant add-on packs. */
export const OwnerRedundantAddonsResponseSchema = z.object({
    items: z.array(OwnerRedundantAddonSchema)
});

/** Reason an add-on pack no longer helps its owner. */
export type RedundantAddonReason = z.infer<typeof RedundantAddonReasonSchema>;
/** One redundant add-on pack returned by the API. */
export type OwnerRedundantAddon = z.infer<typeof OwnerRedundantAddonSchema>;
/** Redundant add-on packs returned by the API. */
export type OwnerRedundantAddonsResponse = z.infer<typeof OwnerRedundantAddonsResponseSchema>;

/** One owner recurring addon returned by the API. */
export type OwnerRecurringAddon = z.infer<typeof OwnerRecurringAddonSchema>;
/** One active one-time boost returned by the API. */
export type OwnerActiveBoost = z.infer<typeof OwnerActiveBoostSchema>;
/** Owner recurring addon list returned by the API. */
export type OwnerRecurringAddonsResponse = z.infer<typeof OwnerRecurringAddonsResponseSchema>;
