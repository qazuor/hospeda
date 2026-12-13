/**
 * A draft that cannot be stored even as quarantined: its type is outside the
 * catalog (the `integration_event.type` CHECK would reject it), its `occurredAt` is
 * not a valid instant, or its natural key is empty. A programming error in a
 * translator, never bad data. The translate step catches it inside the fact's
 * savepoint and marks only that fact failed.
 */
export class IntegrationEventDraftError extends Error {
    readonly code = 'INTEGRATION_EVENT_DRAFT_INVALID' as const;
    readonly naturalKey: string;
    /** Fixed, value-free reason (safe to store as a `failure_reason`). */
    readonly reason: string;

    constructor(input: { readonly naturalKey: string; readonly reason: string }) {
        super(`Integration event draft ${input.naturalKey} cannot be stored: ${input.reason}`);
        this.name = 'IntegrationEventDraftError';
        this.naturalKey = input.naturalKey;
        this.reason = input.reason;
    }
}

/**
 * A fact a translator refuses on purpose instead of guessing (HOS-2780 PR 3).
 *
 * Thrown when the fact lacks something the event needs and no value may be invented
 * in its place. Current uses:
 * - a stored date the event is dated or keyed by is missing, never replaced by the
 *   capture instant (D-14): `SUBSCRIPTION_WITHOUT_CREATION_INSTANT`,
 *   `SUCCESSION_WITHOUT_CLOSE_INSTANT`, `REFUND_WITHOUT_EXECUTION_INSTANT`,
 *   `CHARGEBACK_REVERSAL_WITHOUT_LIFT_INSTANT`;
 * - a row the event names cannot be read (plan option, successor plan, addon of a
 *   complement, payment or its owner, payment amount, billing cycle);
 * - a dependency is not wired (`INTEGRATION_CHANGE_DIRECTION_UNWIRED`).
 * - several S38 events could have applied the plan change a fact captured and
 *   nothing ties one to the fact's transaction (`APPLIED_CHANGE_AMBIGUOUS`, D-16):
 *   events written before D-16 record no `txid`.
 *
 * A thing that genuinely does not exist is NOT one of these: since D-12 a refund or
 * chargeback of a payment that never had a covered period is emitted with null
 * `creditId` / `sequence`. The translate step marks the fact failed as
 * `IntegrationFactUndecidedError:<code>` and keeps it raw, so a requeue once the cause
 * is fixed re-translates it. Nothing is invented and nothing is lost. The message names
 * ids only, never personal values.
 */
export class IntegrationFactUndecidedError extends Error {
    /** Fixed, value-free UPPER_SNAKE code; stored as the fact's `failure_reason`. */
    readonly code: string;

    constructor(input: { readonly code: string; readonly detail: string }) {
        super(`Integration fact left untranslated (${input.code}): ${input.detail}`);
        this.name = 'IntegrationFactUndecidedError';
        this.code = input.code;
    }
}
