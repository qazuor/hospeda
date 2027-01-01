import { eq, inArray, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { destinations } from '../../schemas/destination/destination.dbschema.ts';
import { events } from '../../schemas/event/event.dbschema.ts';
import { eventLocations } from '../../schemas/event/event_location.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import { hostTrades } from '../../schemas/host-trade/host_trade.dbschema.ts';
import { partners } from '../../schemas/partner/partner.dbschema.ts';
import { partnerTypes } from '../../schemas/partner/partner-type.dbschema.ts';
import { posts } from '../../schemas/post/post.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import { addons } from '../../schemas/vertical/addon-catalog.dbschema.ts';
import { addonInstances, addonProducts } from '../../schemas/vertical/addon-product.dbschema.ts';
import { billingOptions } from '../../schemas/vertical/billing-option.dbschema.ts';
import { manualPayments } from '../../schemas/vertical/manual-payment.dbschema.ts';
import { payments } from '../../schemas/vertical/payment.dbschema.ts';
import { plans, planVersions } from '../../schemas/vertical/plan-catalog.dbschema.ts';
import { refunds } from '../../schemas/vertical/refund.dbschema.ts';
import { subscriptions } from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import {
    hostTradeCategoryNames,
    manualPaymentReceiptAmounts,
    PERSON_COLUMNS,
    partnerTypeJoin,
    SUBSCRIPTION_COLUMNS
} from './entity-ref.columns.ts';

/** The ids to look up, all of one type, and the transaction to read in. */
interface FindInput {
    readonly ids: readonly string[];
    readonly tx?: DrizzleClient;
}

/**
 * What it takes to name an entity from its id (HOS-4583). Each method is ONE query whatever the
 * number of ids, so a page of a list costs at most one query per type of entity in it.
 *
 * Every method returns soft-deleted rows too, with their `deletedAt`: telling «deleted» from
 * «does not exist» is the point. Ids must be valid UUIDs. Nothing here checks permissions.
 */
export const entityRefModel = {
    /** Accommodations or experiences, with destination and owner. */
    async findListings({
        ids,
        type,
        tx
    }: FindInput & { readonly type: 'accommodation' | 'experience' }) {
        const table = type === 'accommodation' ? accommodations : experiences;
        return (tx ?? getDb())
            .select({
                id: table.id,
                name: table.name,
                deletedAt: table.deletedAt,
                publicationStatus: table.publicationStatus,
                destinationName: destinations.name,
                owner: PERSON_COLUMNS
            })
            .from(table)
            .leftJoin(destinations, eq(destinations.id, table.destinationId))
            .leftJoin(users, eq(users.id, table.ownerId))
            .where(inArray(table.id, [...ids]));
    },

    /** Venues, with type and destination. */
    async findVenues({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: venues.id,
                name: venues.name,
                deletedAt: venues.deletedAt,
                publicationStatus: venues.publicationStatus,
                venueType: venues.type,
                destinationName: destinations.name
            })
            .from(venues)
            .leftJoin(destinations, eq(destinations.id, venues.destinationId))
            .where(inArray(venues.id, [...ids]));
    },

    /** Destinations, with their location (the province is in it). */
    async findDestinations({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: destinations.id,
                name: destinations.name,
                deletedAt: destinations.deletedAt,
                location: destinations.location
            })
            .from(destinations)
            .where(inArray(destinations.id, [...ids]));
    },

    /** Events, with date and place. */
    async findEvents({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: events.id,
                name: events.name,
                deletedAt: events.deletedAt,
                date: events.date,
                placeName: eventLocations.placeName,
                destinationName: destinations.name
            })
            .from(events)
            .leftJoin(eventLocations, eq(eventLocations.id, events.locationId))
            .leftJoin(
                destinations,
                sql`${destinations.id} = coalesce(${events.destinationId}, ${eventLocations.destinationId})`
            )
            .where(inArray(events.id, [...ids]));
    },

    /** Posts, with editorial state and dates. */
    async findPosts({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: posts.id,
                name: posts.title,
                deletedAt: posts.deletedAt,
                lifecycleState: posts.lifecycleState,
                publishedAt: posts.publishedAt,
                createdAt: posts.createdAt
            })
            .from(posts)
            .where(inArray(posts.id, [...ids]));
    },

    /** People. */
    async findUsers({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({ id: users.id, ...PERSON_COLUMNS })
            .from(users)
            .where(inArray(users.id, [...ids]));
    },

    /** Providers (host trades), with trades and city. */
    async findHostTrades({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: hostTrades.id,
                name: hostTrades.name,
                deletedAt: hostTrades.deletedAt,
                categoryNames: hostTradeCategoryNames,
                destinationName: destinations.name
            })
            .from(hostTrades)
            .leftJoin(destinations, eq(destinations.id, hostTrades.destinationId))
            .where(inArray(hostTrades.id, [...ids]));
    },

    /** Plans of the catalog, with the vertical they sell in. */
    async findPlans({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: plans.id,
                planName: plans.name,
                planSlug: plans.slug,
                vertical: plans.vertical
            })
            .from(plans)
            .where(inArray(plans.id, [...ids]));
    },

    /** Partners, with their type in Spanish. */
    async findPartners({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: partners.id,
                name: partners.name,
                deletedAt: partners.deletedAt,
                typeName: sql<string | null>`${partnerTypes.nameI18n}->>'es'`
            })
            .from(partners)
            .leftJoin(partnerTypes, partnerTypeJoin)
            .where(inArray(partners.id, [...ids]));
    },

    /** Subscriptions, with person and what they sell. */
    async findSubscriptions({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: subscriptions.id,
                person: PERSON_COLUMNS,
                ...SUBSCRIPTION_COLUMNS
            })
            .from(subscriptions)
            .leftJoin(users, eq(users.id, subscriptions.userId))
            .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .leftJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
            .leftJoin(addonInstances, eq(addonInstances.complementSubscriptionId, subscriptions.id))
            .leftJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
            .leftJoin(addons, eq(addons.id, addonProducts.addonId))
            .where(inArray(subscriptions.id, [...ids]));
    },

    /** Acquired add-ons, with owner, name and the subscription that renews them when there is one. */
    async findAddonInstances({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: addonInstances.id,
                subscriptionId: addonInstances.complementSubscriptionId,
                acquiredAt: addonInstances.createdAt,
                addonName: addons.name,
                person: PERSON_COLUMNS
            })
            .from(addonInstances)
            .leftJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
            .leftJoin(addons, eq(addons.id, addonProducts.addonId))
            .leftJoin(users, eq(users.id, addonInstances.ownerId))
            .where(inArray(addonInstances.id, [...ids]));
    },

    /**
     * Provider payments, with person and what was paid. A payment belongs to a subscription or to
     * a one-time add-on, never to both, so the add-on join yields at most one row.
     */
    async findPayments({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: payments.id,
                subscriptionId: payments.subscriptionId,
                amountMinor: payments.amount,
                currency: payments.currency,
                paidAt: payments.factAt,
                providerPaymentId: payments.providerPaymentId,
                person: PERSON_COLUMNS,
                ...SUBSCRIPTION_COLUMNS
            })
            .from(payments)
            .leftJoin(subscriptions, eq(subscriptions.id, payments.subscriptionId))
            .leftJoin(
                addonInstances,
                or(
                    eq(addonInstances.id, payments.addonInstanceId),
                    eq(addonInstances.complementSubscriptionId, subscriptions.id)
                )
            )
            .leftJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
            .leftJoin(addons, eq(addons.id, addonProducts.addonId))
            .leftJoin(
                users,
                sql`${users.id} = coalesce(${subscriptions.userId}, ${addonInstances.ownerId})`
            )
            .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .leftJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
            .where(inArray(payments.id, [...ids]));
    },

    /** Manual payments, with person, what was paid and the amount a receipt proves. */
    async findManualPayments({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: manualPayments.id,
                subscriptionId: manualPayments.subscriptionId,
                registeredAt: manualPayments.registeredAt,
                periodStart: manualPayments.periodStart,
                receiptAmounts: manualPaymentReceiptAmounts,
                person: PERSON_COLUMNS,
                ...SUBSCRIPTION_COLUMNS
            })
            .from(manualPayments)
            .leftJoin(subscriptions, eq(subscriptions.id, manualPayments.subscriptionId))
            .leftJoin(users, eq(users.id, subscriptions.userId))
            .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .leftJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
            .leftJoin(addonInstances, eq(addonInstances.complementSubscriptionId, subscriptions.id))
            .leftJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
            .leftJoin(addons, eq(addons.id, addonProducts.addonId))
            .where(inArray(manualPayments.id, [...ids]));
    },

    /** Refunds, with person, what was paid and the date of the payment they return. */
    async findRefunds({ ids, tx }: FindInput) {
        return (tx ?? getDb())
            .select({
                id: refunds.id,
                amountMinor: refunds.amount,
                refundStatus: refunds.status,
                currency: payments.currency,
                paidAt: payments.factAt,
                manualRegisteredAt: manualPayments.registeredAt,
                manualPeriodStart: manualPayments.periodStart,
                person: PERSON_COLUMNS,
                ...SUBSCRIPTION_COLUMNS
            })
            .from(refunds)
            .leftJoin(payments, eq(payments.id, refunds.paymentId))
            .leftJoin(manualPayments, eq(manualPayments.id, refunds.manualPaymentId))
            .leftJoin(
                subscriptions,
                sql`${subscriptions.id} = coalesce(${payments.subscriptionId}, ${manualPayments.subscriptionId})`
            )
            .leftJoin(
                addonInstances,
                or(
                    eq(addonInstances.id, payments.addonInstanceId),
                    eq(addonInstances.complementSubscriptionId, subscriptions.id)
                )
            )
            .leftJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
            .leftJoin(addons, eq(addons.id, addonProducts.addonId))
            .leftJoin(
                users,
                sql`${users.id} = coalesce(${subscriptions.userId}, ${addonInstances.ownerId})`
            )
            .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .leftJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
            .where(inArray(refunds.id, [...ids]));
    }
} as const;
