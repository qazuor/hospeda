import type { SelectIntegrationEvent } from '@repo/db';
import {
    type IntegrationEventEnvelope,
    IntegrationEventTypeSchema,
    IntegrationVerticalSchema
} from '@repo/schemas';

/**
 * Builds the wire envelope of a stored event (contract v1, "Sobre de evento"). The
 * one shape both the feed and the push serve: `created_at` becomes `emittedAt`, the
 * subject columns become `subject`.
 *
 * A stored event that is not quarantined was validated against
 * `IntegrationEventSchema` before insert, so the narrowing below never drops a real
 * value; it only keeps the types honest without a cast.
 *
 * @param input - `{ event }`, the stored row.
 * @returns The envelope.
 * @throws Error when the stored type is outside the catalog (the column CHECK forbids it).
 */
export function toIntegrationEventEnvelope(input: {
    readonly event: SelectIntegrationEvent;
}): IntegrationEventEnvelope {
    const { event } = input;
    const vertical = IntegrationVerticalSchema.safeParse(event.subjectVertical);
    return {
        id: event.id,
        seq: Number(event.seq),
        type: IntegrationEventTypeSchema.parse(event.type),
        version: event.version,
        occurredAt: event.occurredAt.toISOString(),
        emittedAt: event.createdAt.toISOString(),
        historical: event.historical,
        naturalKey: event.naturalKey,
        subject: {
            userId: event.subjectUserId,
            vertical: vertical.success ? vertical.data : null
        },
        data: { ...event.data }
    };
}
