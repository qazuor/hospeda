import type { z } from 'zod';
import { AccountClosedDataSchema } from './account-closed.data.schema.js';
import { AgreementVersionChangedDataSchema } from './agreement-version-changed.data.schema.js';
import { CatalogChangedDataSchema } from './catalog-changed.data.schema.js';
import type { IntegrationEventType } from './integration-event-types.js';
import { ListingCreatedDataSchema } from './listing-created.data.schema.js';
import { ListingStatusChangedDataSchema } from './listing-status-changed.data.schema.js';
import { ListingUpdatedDataSchema } from './listing-updated.data.schema.js';
import { PaymentChargebackReversedDataSchema } from './payment-chargeback-reversed.data.schema.js';
import { PaymentCreditedDataSchema } from './payment-credited.data.schema.js';
import { PaymentRefundedDataSchema } from './payment-refunded.data.schema.js';
import { PaymentReleasedDataSchema } from './payment-released.data.schema.js';
import { SubscriptionCreatedDataSchema } from './subscription-created.data.schema.js';
import { SubscriptionPlanChangedDataSchema } from './subscription-plan-changed.data.schema.js';
import { SubscriptionStatusChangedDataSchema } from './subscription-status-changed.data.schema.js';
import { TrialEndedDataSchema } from './trial-ended.data.schema.js';
import { TrialExtendedDataSchema } from './trial-extended.data.schema.js';
import { TrialReopenedDataSchema } from './trial-reopened.data.schema.js';
import { TrialStartedDataSchema } from './trial-started.data.schema.js';
import { UserCreatedDataSchema } from './user-created.data.schema.js';
import { UserUpdatedDataSchema } from './user-updated.data.schema.js';

/**
 * The strict `data` schema of every integration event type (HOS-2780 section 8.3).
 *
 * Keyed by the full catalog, so a type added to `INTEGRATION_EVENT_TYPES` without
 * its schema fails to compile. Every schema is `.strict()`: Hospeda never emits an
 * undeclared field by accident.
 */
export const INTEGRATION_EVENT_DATA_SCHEMAS = {
    'user.created': UserCreatedDataSchema,
    'user.updated': UserUpdatedDataSchema,
    'listing.created': ListingCreatedDataSchema,
    'listing.updated': ListingUpdatedDataSchema,
    'listing.status_changed': ListingStatusChangedDataSchema,
    'trial.started': TrialStartedDataSchema,
    'trial.extended': TrialExtendedDataSchema,
    'trial.reopened': TrialReopenedDataSchema,
    'trial.ended': TrialEndedDataSchema,
    'subscription.created': SubscriptionCreatedDataSchema,
    'subscription.status_changed': SubscriptionStatusChangedDataSchema,
    'subscription.plan_changed': SubscriptionPlanChangedDataSchema,
    'payment.credited': PaymentCreditedDataSchema,
    'payment.released': PaymentReleasedDataSchema,
    'payment.refunded': PaymentRefundedDataSchema,
    'payment.chargeback_reversed': PaymentChargebackReversedDataSchema,
    'account.closed': AccountClosedDataSchema,
    'catalog.changed': CatalogChangedDataSchema,
    'agreement.version_changed': AgreementVersionChangedDataSchema
} as const satisfies { readonly [K in IntegrationEventType]: z.ZodType };

/** The `data` shape of one integration event type. */
export type IntegrationEventData<T extends IntegrationEventType> = z.infer<
    (typeof INTEGRATION_EVENT_DATA_SCHEMAS)[T]
>;
