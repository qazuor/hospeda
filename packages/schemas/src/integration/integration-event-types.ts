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
 * Event types whose envelope `subject.vertical` is always required (contract v1:
 * trial events and plan changes always carry a vertical; the payer of an
 * agreement is the one `subscription.*`/`payment.*` exception, below).
 */
export const INTEGRATION_EVENT_TYPES_WITH_VERTICAL: readonly IntegrationEventType[] =
    INTEGRATION_EVENT_TYPES.filter(
        (type) => type.startsWith('trial.') || type === 'subscription.plan_changed'
    );

/**
 * Event types whose envelope `subject.vertical` may be null only when their
 * `data` carries class `ACUERDO` (HOS-2211): an agreement payer is vertical-less,
 * and the agreement block carries the lines instead. The `subscription.*` and
 * `payment.*` events without a class in their data (`status_changed`, `released`,
 * `refunded`, `chargeback_reversed`) accept null unconditionally: the translators
 * keep the non-null rule with an assertion (AC-15.8).
 */
export const INTEGRATION_EVENT_TYPES_VERTICAL_NULLABLE_FOR_AGREEMENT: readonly IntegrationEventType[] =
    ['subscription.created', 'payment.credited'];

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
