import { z } from 'zod';
import {
    IntegrationIdSchema,
    IntegrationInstantSchema,
    IntegrationVerticalSchema
} from './integration-common.schema.js';
import { INTEGRATION_EVENT_DATA_SCHEMAS } from './integration-event-data-schemas.js';
import {
    INTEGRATION_EVENT_TYPES_VERTICAL_NULLABLE_FOR_AGREEMENT,
    INTEGRATION_EVENT_TYPES_WITH_VERTICAL,
    INTEGRATION_EVENT_TYPES_WITHOUT_USER,
    INTEGRATION_EVENT_TYPES_WITHOUT_VERTICAL,
    type IntegrationEventType,
    IntegrationEventTypeSchema
} from './integration-event-types.js';

/** Largest envelope Hospeda sends, in bytes of its JSON (contract v1: "Máximo 256 KiB"). */
export const INTEGRATION_EVENT_MAX_ENVELOPE_BYTES = 256 * 1024;

/** The current version of every v1 event type. */
export const INTEGRATION_EVENT_VERSION = 1;

/** Who and which vertical an event is about (contract v1). */
export const IntegrationEventSubjectSchema = z
    .object({
        userId: IntegrationIdSchema.nullable(),
        vertical: IntegrationVerticalSchema.nullable()
    })
    .strict();

/** The `subject` of an integration event. */
export type IntegrationEventSubject = z.infer<typeof IntegrationEventSubjectSchema>;

/**
 * The event envelope with an opaque `data` object (contract v1, "Sobre de evento").
 *
 * Use {@link IntegrationEventSchema} to validate `data` against its type as well.
 */
export const IntegrationEventEnvelopeSchema = z
    .object({
        id: IntegrationIdSchema,
        seq: z.number().int().positive(),
        type: IntegrationEventTypeSchema,
        version: z.number().int().positive(),
        occurredAt: IntegrationInstantSchema,
        emittedAt: IntegrationInstantSchema,
        historical: z.boolean(),
        naturalKey: z.string().min(1),
        subject: IntegrationEventSubjectSchema,
        data: z.record(z.string(), z.unknown())
    })
    .strict();

/** An integration event envelope with an unvalidated `data`. */
export type IntegrationEventEnvelope = z.infer<typeof IntegrationEventEnvelopeSchema>;

/** Whether `data` names an agreement payer (`class: 'ACUERDO'`). */
function isAgreementEvent(
    type: IntegrationEventType,
    data: Readonly<Record<string, unknown>> | undefined
): boolean {
    if (type === 'subscription.created') return data?.class === 'ACUERDO';
    if (type === 'payment.credited') return data?.subscriptionClass === 'ACUERDO';
    return false;
}

/**
 * Checks the subject rules of contract v1 for one type: `trial.*` and
 * `subscription.plan_changed` always carry a vertical; `subscription.created` and
 * `payment.credited` may be null only for an `ACUERDO` payer; the class-less
 * `subscription.status_changed`, `payment.released`, `payment.refunded` and
 * `payment.chargeback_reversed` accept null (the translators keep the rule); user
 * events never do; `catalog.changed` has no user.
 *
 * @param input - The event type, its subject and, to apply the agreement exception, its `data`.
 * @returns The list of rule violations, empty when the subject is valid.
 */
export function checkIntegrationEventSubject(input: {
    readonly type: IntegrationEventType;
    readonly subject: IntegrationEventSubject;
    readonly data?: Readonly<Record<string, unknown>>;
}): readonly string[] {
    const issues: string[] = [];
    const verticalRequired =
        INTEGRATION_EVENT_TYPES_WITH_VERTICAL.includes(input.type) ||
        (INTEGRATION_EVENT_TYPES_VERTICAL_NULLABLE_FOR_AGREEMENT.includes(input.type) &&
            !isAgreementEvent(input.type, input.data));
    if (verticalRequired && input.subject.vertical === null) {
        issues.push(`subject.vertical must not be null for ${input.type}`);
    }
    if (
        INTEGRATION_EVENT_TYPES_WITHOUT_VERTICAL.includes(input.type) &&
        input.subject.vertical !== null
    ) {
        issues.push(`subject.vertical must be null for ${input.type}`);
    }
    if (
        INTEGRATION_EVENT_TYPES_WITHOUT_USER.includes(input.type) &&
        input.subject.userId !== null
    ) {
        issues.push(`subject.userId must be null for ${input.type}`);
    }
    if (
        !INTEGRATION_EVENT_TYPES_WITHOUT_USER.includes(input.type) &&
        input.subject.userId === null
    ) {
        issues.push(`subject.userId must not be null for ${input.type}`);
    }
    return issues;
}

/**
 * A full integration event: the envelope, the subject rules of its type and its
 * `data` validated strictly against `INTEGRATION_EVENT_DATA_SCHEMAS[type]`. This is
 * the schema of the contract test (AC-17) and of the validation before insert.
 */
export const IntegrationEventSchema = IntegrationEventEnvelopeSchema.superRefine((event, ctx) => {
    for (const message of checkIntegrationEventSubject({
        type: event.type,
        subject: event.subject,
        data: event.data
    })) {
        ctx.addIssue({ code: 'custom', path: ['subject'], message });
    }
    const parsed = INTEGRATION_EVENT_DATA_SCHEMAS[event.type].safeParse(event.data);
    if (!parsed.success) {
        // Re-raised with their own code (not as `custom`), so a quarantine reason built
        // from paths and codes still says what was wrong without quoting values.
        for (const issue of parsed.error.issues) {
            ctx.addIssue({
                ...issue,
                path: ['data', ...issue.path.map((segment) => String(segment))]
            });
        }
    }
});
