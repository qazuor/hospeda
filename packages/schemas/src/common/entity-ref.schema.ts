import { z } from 'zod';
import { AdminSubscriptionStatusSchema } from '../api/billing/subscription-admin.schema.js';
import { BillingCycleSchema } from '../catalog/plan-publication.schema.js';
import { LifecycleStatusEnumSchema } from '../enums/lifecycle-state.schema.js';
import { VenueTypeEnumSchema } from '../enums/venue-type.schema.js';
import { VerticalEnumSchema } from '../enums/vertical.schema.js';

/**
 * How the admin panel names a thing it only holds the id of (HOS-4574): what it is called,
 * what tells it apart from another one with the same name, and why the name is missing when
 * it is. The server sends data and never Spanish copy, dates or amounts already formatted:
 * the `EntityRef` component of the panel writes them.
 */

/**
 * Everything a reference can point to. A closed set: a new type also needs its address in
 * `ENTITY_REF_ROUTES` and its copy under `admin-common.entityRef.types`, and neither compiles
 * without them. Card and manual payments live in different tables, so they are two types.
 */
export const EntityRefTypeSchema = z.enum([
    'accommodation',
    'experience',
    'venue',
    'destination',
    'event',
    'post',
    'user',
    'hostTrade',
    'partner',
    'subscription',
    'addonInstance',
    'payment',
    'manualPayment',
    'refund',
    'plan'
]);
/** One type of {@link EntityRefTypeSchema}. */
export type EntityRefType = z.infer<typeof EntityRefTypeSchema>;

/** One fact that tells an entity apart. The panel joins them with « · » in the order received. */
export const EntityRefContextPartSchema = z.discriminatedUnion('kind', [
    /** Text stored as is: a city, an email, a plan name. Never a translatable label. */
    z.object({ kind: z.literal('text'), value: z.string().min(1) }),
    /** An owner or customer. `name: null` with `deleted` is a closed account without personal data. */
    z.object({
        kind: z.literal('person'),
        name: z.string().min(1).nullable(),
        deleted: z.boolean()
    }),
    /** An instant, shown as its day in the market time zone. */
    z.object({ kind: z.literal('date'), at: z.iso.datetime() }),
    /** A date known only up to its month (UTC). */
    z.object({ kind: z.literal('month'), at: z.iso.datetime() }),
    /** When the payment behind a refund was made. */
    z.object({ kind: z.literal('paymentDate'), at: z.iso.datetime() }),
    /** The id Mercado Pago knows the payment by; staff search for it there. */
    z.object({ kind: z.literal('providerPaymentId'), value: z.string().min(1) }),
    z.object({ kind: z.literal('paymentMethod'), value: z.enum(['CARD', 'MANUAL']) }),
    z.object({ kind: z.literal('vertical'), value: VerticalEnumSchema }),
    z.object({ kind: z.literal('cycle'), value: BillingCycleSchema }),
    /** An add-on paid once or granted: nothing renews it, so there is no subscription to open. */
    z.object({ kind: z.literal('withoutSubscription') }),
    z.object({ kind: z.literal('venueType'), value: VenueTypeEnumSchema }),
    z.object({ kind: z.literal('lifecycleState'), value: LifecycleStatusEnumSchema }),
    z.object({ kind: z.literal('subscriptionStatus'), value: AdminSubscriptionStatusSchema }),
    z.object({
        kind: z.literal('refundStatus'),
        value: z.enum(['REQUESTED', 'CONFIRMED', 'EXECUTED', 'FAILED'])
    })
]);
/** One fact of {@link EntityRefContextPartSchema}. */
export type EntityRefContextPart = z.infer<typeof EntityRefContextPartSchema>;

/**
 * What the entity is called: its stored name or, for money, the facts its title is made of.
 * `amountMinor: null` means nobody recorded the amount; it is not zero.
 */
export const EntityRefNameSchema = z.union([
    z.string().min(1),
    z.object({
        kind: z.literal('payment'),
        amountMinor: z.number().int().nullable(),
        currency: z.string().nullable(),
        paidAt: z.iso.datetime()
    }),
    z.object({
        kind: z.literal('refund'),
        amountMinor: z.number().int(),
        currency: z.string().nullable()
    })
]);
/** The name of {@link EntityRefNameSchema}. */
export type EntityRefName = z.infer<typeof EntityRefNameSchema>;

const identity = {
    type: EntityRefTypeSchema,
    /** The id as stored. Only for copying and linking; never send it as `name`. */
    id: z.string().min(1)
};
const known = {
    ...identity,
    /** `null` when it exists without a name; the panel says so. */
    name: EntityRefNameSchema.nullable(),
    context: z.array(EntityRefContextPartSchema)
};
const nameless = {
    ...identity,
    name: z.null(),
    context: z.array(EntityRefContextPartSchema).max(0)
};

/**
 * A reference to one entity. The status decides what may come with it:
 * - `ok`: it exists. The only one the panel links.
 * - `deleted`: soft-deleted, with whatever name was kept.
 * - `missing`: no row, or its content was purged.
 * - `forbidden`: the viewer may not know the name, so none travels.
 *
 * A failed request is not a status: it belongs to the request, so the panel states it with the
 * `loadError` prop of its component.
 */
export const EntityRefSchema = z.discriminatedUnion('status', [
    z.object({
        ...known,
        status: z.literal('ok'),
        /** Payments and add-ons only: the subscription they belong to, which is the page they link to. */
        subscriptionId: z.string().min(1).optional()
    }),
    z.object({ ...known, status: z.literal('deleted') }),
    z.object({ ...nameless, status: z.literal('missing') }),
    z.object({ ...nameless, status: z.literal('forbidden') })
]);
/** A reference of {@link EntityRefSchema}. */
export type EntityRef = z.infer<typeof EntityRefSchema>;

/** At most one screen's worth of references, including any legacy UUIDs. */
export const ResolveEntityRefsInputSchema = z.object({
    refs: z.array(z.object({ ...identity, id: identity.id.max(128) })).max(100)
});

/** The distinct references returned by the admin lookup. */
export const ResolveEntityRefsOutputSchema = z.object({ refs: z.array(EntityRefSchema) });
