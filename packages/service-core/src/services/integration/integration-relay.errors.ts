/**
 * A translator threw while turning one fact into events. The whole translate
 * transaction rolls back: no event is written and the fact stays for the next run.
 */
export class IntegrationTranslationError extends Error {
    readonly code = 'INTEGRATION_TRANSLATION_FAILED' as const;
    readonly factId: number;
    readonly tableName: string;

    constructor(input: {
        readonly factId: number;
        readonly tableName: string;
        readonly cause: unknown;
    }) {
        super(
            `Integration translator for ${input.tableName} failed on fact ${input.factId}: ${
                input.cause instanceof Error ? input.cause.message : String(input.cause)
            }`,
            { cause: input.cause }
        );
        this.name = 'IntegrationTranslationError';
        this.factId = input.factId;
        this.tableName = input.tableName;
    }
}

/**
 * A draft that cannot even be stored as quarantined: its type is outside the
 * catalog (the `integration_event.type` CHECK would reject it) or its `occurredAt`
 * is not a valid instant. A programming error in a translator, never bad data.
 */
export class IntegrationEventDraftError extends Error {
    readonly code = 'INTEGRATION_EVENT_DRAFT_INVALID' as const;
    readonly naturalKey: string;

    constructor(input: { readonly naturalKey: string; readonly reason: string }) {
        super(`Integration event draft ${input.naturalKey} cannot be stored: ${input.reason}`);
        this.name = 'IntegrationEventDraftError';
        this.naturalKey = input.naturalKey;
    }
}
