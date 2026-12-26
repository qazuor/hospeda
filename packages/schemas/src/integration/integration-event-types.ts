import { z } from 'zod';

/**
 * The closed catalog of outbound integration event types (HOS-2780, contract v1).
 *
 * The wire contract lives in `.specs/HOS-2780-integraciones-salientes/docs/contract-v1.md`.
 * This list is the contract's event types plus two additive ones:
 * `catalog.changed` (catalog section of the contract) and
 * `payment.chargeback_reversed` (owner decision D-6, proposed addendum).
 *
 * The `integration_event.type` CHECK constraint is generated from this tuple, the
 * same way `domain_event_event_type_check` is generated from `DOMAIN_EVENT_TYPES`.
 * Adding a type is additive (contract `version` stays 1); removing or renaming one
 * breaks every consumer and needs a new contract version.
 */
export const INTEGRATION_EVENT_TYPES = [
    'user.created',
    'user.updated',
    'listing.created',
    'listing.updated',
    'listing.status_changed',
    'trial.started',
    'trial.extended',
    'trial.reopened',
    'trial.ended',
    'subscription.created',
    'subscription.status_changed',
    'subscription.plan_changed',
    'payment.credited',
    'payment.released',
    'payment.refunded',
    'payment.chargeback_reversed',
    'account.closed',
    'catalog.changed',
    'agreement.version_changed'
] as const;

/** One type of the outbound integration event catalog. */
export type IntegrationEventType = (typeof INTEGRATION_EVENT_TYPES)[number];

/** Zod schema of {@link IntegrationEventType}. */
export const IntegrationEventTypeSchema = z.enum(INTEGRATION_EVENT_TYPES);

/**
 * Event types whose envelope `subject.vertical` is never null (contract v1:
 * "`trial.*`, `subscription.*` y `payment.*` siempre traen `subject.vertical` no nulo").
 */
export const INTEGRATION_EVENT_TYPES_WITH_VERTICAL: readonly IntegrationEventType[] =
    INTEGRATION_EVENT_TYPES.filter(
        (type) =>
            type.startsWith('trial.') ||
            type.startsWith('subscription.') ||
            type.startsWith('payment.')
    );

/**
 * The payment event types that may carry `subject.vertical: null`, and only when their
 * `data.subscriptionId` is null (addendum, owner decision 2026-12-05): a one-time
 * addon instance payment whose product fits several verticals stores none of them, so
 * no vertical exists to send. Every other event of these types keeps the rule above.
 */
export const INTEGRATION_EVENT_TYPES_VERTICAL_NULLABLE_WITHOUT_SUBSCRIPTION: readonly IntegrationEventType[] =
    ['payment.refunded', 'payment.chargeback_reversed'];

/** Event types whose envelope vertical is null (user and multi-vertical agreement events). */
export const INTEGRATION_EVENT_TYPES_WITHOUT_VERTICAL: readonly IntegrationEventType[] = [
    'user.created',
    'user.updated',
    'account.closed',
    'agreement.version_changed'
];

/** Event types whose envelope `subject.userId` is always null (no person is the subject). */
export const INTEGRATION_EVENT_TYPES_WITHOUT_USER: readonly IntegrationEventType[] = [
    'catalog.changed'
];

/**
 * Scopes an integration client's API key may hold (HOS-2780 NG-1, section 8.1).
 * v1 knows only the two read scopes; commands from a client are a later phase.
 * The `integration_client.scopes` CHECK constraint is generated from this tuple.
 */
export const INTEGRATION_CLIENT_SCOPES = ['events:read', 'catalog:read'] as const;

/** One scope of {@link INTEGRATION_CLIENT_SCOPES}. */
export type IntegrationClientScope = (typeof INTEGRATION_CLIENT_SCOPES)[number];

/** Zod schema of {@link IntegrationClientScope}. */
export const IntegrationClientScopeSchema = z.enum(INTEGRATION_CLIENT_SCOPES);
