/**
 * @file requested-units.ts
 * @description The units a guest asked about in a complex or hotel, as the inquiry
 * tools tell them (HOS-4129). They come from the copy stored in the conversation
 * when it was sent, so a group renamed or deleted afterwards keeps the name the
 * guest saw and no other table is read.
 */

import type { ConversationRequestedUnit } from '@repo/schemas';
import { wrapUntrustedText } from '../untrusted-data';

/** One kind of unit a guest asked about. */
export interface RequestedUnit {
    /** Name of the unit group when the guest wrote, inside the untrusted-data envelope. */
    readonly name: string;
    /** How many of them (beds, when the group is sold by bed). */
    readonly count: number;
}

/** What an inquiry says about units. Empty when the guest named none. */
export interface RequestedUnits {
    /** Present only when the guest asked about specific units. */
    readonly requestedUnits?: readonly RequestedUnit[];
    /** How many kinds of unit were left out; present only when some were. */
    readonly requestedUnitsOmitted?: number;
}

/**
 * The units stored in a conversation, as the tools answer them.
 *
 * @param input.stored - The column of the conversation
 * @param input.maxLines - Most kinds of unit to list; all of them when omitted
 * @returns The fields to add to the inquiry; none when the guest named no unit
 */
export function toRequestedUnits({
    stored,
    maxLines = Number.POSITIVE_INFINITY
}: {
    readonly stored: readonly ConversationRequestedUnit[] | null | undefined;
    readonly maxLines?: number;
}): RequestedUnits {
    if (!Array.isArray(stored) || stored.length === 0) return {};
    const lines = stored.slice(0, maxLines);
    const omitted = stored.length - lines.length;
    return {
        requestedUnits: lines.map(({ name, count }) => ({
            name: wrapUntrustedText({ text: name, source: 'unit_name' }),
            count
        })),
        ...(omitted > 0 ? { requestedUnitsOmitted: omitted } : {})
    };
}
