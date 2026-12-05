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
 * A fact the contract cannot express yet, refused on purpose instead of guessed
 * (HOS-2780 PR 3).
 *
 * Thrown by a translator when the spec leaves the event undefined for the fact, for
 * example a refund of a payment that never had a covered period: the contract sends
 * `creditId: null` there but still requires a positive `sequence`. The translate step
 * marks the fact failed as `IntegrationFactUndecidedError:<code>` and keeps it raw, so
 * a requeue after the owner decides re-translates it. Nothing is invented and nothing
 * is lost. The message names ids only, never personal values.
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
