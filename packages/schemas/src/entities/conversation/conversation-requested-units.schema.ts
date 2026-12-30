/**
 * @module entities/conversation/conversation-requested-units.schema
 *
 * The units a guest asks about when writing to a complex or a hotel (HOS-55).
 * The request names them by id; the server copies each name, so the inquiry
 * still reads well after a group is renamed or deleted.
 */

import { z } from 'zod';

/** Most lines one inquiry may carry. */
export const INQUIRY_MAX_REQUESTED_UNITS = 50;

/**
 * Most units (or beds, in a dorm) of ONE group an inquiry may ask for, adding up
 * repeated lines. Same number as the guest maximum: nobody needs more units than people.
 */
export const INQUIRY_MAX_UNIT_COUNT = 100;

/**
 * One line of the units asked about, as the client sends it. `.strict()`: a client
 * that sends a `name` is refused, the name is always the server's.
 */
export const RequestedUnitInputSchema = z
    .object({
        unitGroupId: z
            .string()
            .uuid({ message: 'zodError.conversation.requestedUnits.unitGroupId.invalid' }),
        count: z
            .number()
            .int({ message: 'zodError.conversation.requestedUnits.count.invalid' })
            .min(1, { message: 'zodError.conversation.requestedUnits.count.min' })
            .max(INQUIRY_MAX_UNIT_COUNT, {
                message: 'zodError.conversation.requestedUnits.count.max'
            })
    })
    .strict();

/** TypeScript type inferred from {@link RequestedUnitInputSchema}. */
export type RequestedUnitInput = z.infer<typeof RequestedUnitInputSchema>;

/**
 * Adds up the lines that name the same group, in order of first appearance. Ids are
 * lowercased, because Postgres reads a UUID in any case and answers in lowercase.
 *
 * @param input.requestedUnits - The lines as sent.
 * @returns One line per group.
 *
 * @example
 * ```ts
 * mergeRequestedUnits({ requestedUnits: [{ unitGroupId: a, count: 1 }, { unitGroupId: a, count: 2 }] });
 * // [{ unitGroupId: a, count: 3 }]
 * ```
 */
export function mergeRequestedUnits({
    requestedUnits
}: {
    readonly requestedUnits: readonly RequestedUnitInput[];
}): readonly RequestedUnitInput[] {
    const counts = new Map<string, number>();
    for (const { unitGroupId, count } of requestedUnits) {
        const id = unitGroupId.toLowerCase();
        counts.set(id, (counts.get(id) ?? 0) + count);
    }
    return [...counts].map(([unitGroupId, count]) => ({ unitGroupId, count }));
}

/** The units of an initiation request. Repeated groups add up, within the same maximum. */
export const RequestedUnitsInputSchema = z
    .array(RequestedUnitInputSchema)
    .max(INQUIRY_MAX_REQUESTED_UNITS, { message: 'zodError.conversation.requestedUnits.max' })
    .superRefine((requestedUnits, ctx) => {
        const isOver = mergeRequestedUnits({ requestedUnits }).some(
            ({ count }) => count > INQUIRY_MAX_UNIT_COUNT
        );
        if (!isOver) return;
        // A size issue and not a custom one: its maximum fills the text of the message.
        ctx.addIssue({
            code: 'too_big',
            origin: 'number',
            maximum: INQUIRY_MAX_UNIT_COUNT,
            inclusive: true,
            input: requestedUnits,
            message: 'zodError.conversation.requestedUnits.count.max'
        });
    });

/** One line as stored in `conversations.requested_units` and as the thread shows it. */
export const ConversationRequestedUnitSchema = z.object({
    /** The group at the time of the inquiry. It may no longer exist. */
    unitGroupId: z.string().uuid(),
    /** Copied by the server, so the inquiry still reads well after the group is deleted. */
    name: z.string(),
    count: z.number().int().min(1)
});

/** TypeScript type inferred from {@link ConversationRequestedUnitSchema}. */
export type ConversationRequestedUnit = z.infer<typeof ConversationRequestedUnitSchema>;
