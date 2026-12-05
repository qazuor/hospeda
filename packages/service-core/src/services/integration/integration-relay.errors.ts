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
