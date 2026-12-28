import { z } from 'zod';
import { AdminSubscriptionStatusSchema } from '../api/billing/subscription-admin.schema.js';
import { PublicationStatusEnumSchema } from '../enums/publication-status.schema.js';
import { VerticalEnumSchema } from '../enums/vertical.schema.js';

/**
 * Identifier carried by an integration event (row ids of Hospeda's tables).
 *
 * `z.guid()` (any 8-4-4-4-12 hex) instead of `.uuid()`: the event is validated
 * before insert and a failure quarantines it, so a deterministic seed id that is
 * not an RFC 4122 variant must not hide a real fact from the clients.
 */
export const IntegrationIdSchema = z.guid();

/** An instant on the wire: ISO 8601 in UTC with a `Z` suffix (contract v1). */
export const IntegrationInstantSchema = z.iso.datetime();

/** Amount in minor units (centavos), never negative. */
export const IntegrationAmountMinorSchema = z.number().int().nonnegative();

/** The only currency v1 carries. */
export const IntegrationCurrencySchema = z.literal('ARS');

/** 1-based rank of a credited period in its chain (spec section 7.5). */
export const IntegrationSequenceSchema = z.number().int().positive();

/** Every vertical a subject or a plan can belong to (contract v1). */
export const IntegrationVerticalSchema = VerticalEnumSchema;

/** Verticals that publish listings on the wire; partner maps to a listing (spec 8.6). */
export const IntegrationListingVerticalSchema = z.enum([
    'accommodation',
    'venue',
    'experience',
    'partner'
]);

/** Listing status on the wire: the six `PublicationStatusEnum` values. */
export const IntegrationListingStatusSchema = PublicationStatusEnumSchema;

/** How an addon is charged. */
export const IntegrationAddonChargeKindSchema = z.enum(['UNA_VEZ', 'PERIODICO']);

/**
 * A billing cycle name. Open on purpose (contract v1: "valor de BILLING_CYCLES;
 * abierto para ciclos futuros"): consumers decide by `cycleMonths`.
 */
export const IntegrationBillingCycleSchema = z.string().min(1);

/** Persisted subscription status, as stored in `subscription.status`. */
export const IntegrationSubscriptionStatusSchema = AdminSubscriptionStatusSchema;

/** Subscription classes that reach the wire: a `LAPIDA` never produces an event. */
export const IntegrationSubscriptionClassSchema = z.enum(['PRINCIPAL', 'COMPLEMENTO', 'ACUERDO']);
