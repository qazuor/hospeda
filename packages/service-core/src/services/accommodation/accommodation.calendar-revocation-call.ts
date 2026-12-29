/**
 * @file accommodation.calendar-revocation-call.ts
 * @description The single, defensive call into the calendar revocation port
 * (HOS-663, shared with HOS-1377).
 *
 * Both paths that close a host's calendar grant go through here: the
 * delete-time cascade and the host-initiated disconnect. It lives in its own
 * module, rather than in either caller, so neither has to import the other and
 * there is exactly one place that decides what a malformed adapter answer
 * means.
 *
 * Only `import type` from the cascade module: a value import would close a
 * runtime cycle, because the cascade imports this file.
 */

import type { DrizzleClient } from '@repo/db';
import type { OccupancySourceEnum } from '@repo/schemas';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause';
import type {
    CalendarConnectionRevocationPort,
    CalendarConnectionRevocationResult
} from './accommodation.calendar-cascade';

/** What was thrown, without the values of a failed query: the text is stored and logged. */
function describeThrown(error: unknown): string {
    const code = extractPostgresErrorCause(error)?.code;
    if (code !== undefined) return `database error ${code}`;
    const message = error instanceof Error ? error.message : String(error);
    return message.includes('Failed query:') ? 'database error' : message;
}

/** Input for {@link askPortToRevoke}. */
export interface AskPortToRevokeInput {
    /** The registered adapter, or `undefined` when none is. */
    readonly port: CalendarConnectionRevocationPort | undefined;
    /** The connection row whose credential to revoke. */
    readonly connectionId: string;
    /** The connection's provider. */
    readonly provider: OccupancySourceEnum;
    /** Every connection the same operation closes, when it closes several. */
    readonly closingConnectionIds?: readonly string[];
    /** The caller's transaction, if any. */
    readonly tx?: DrizzleClient;
}

/**
 * Calls the port for one connection and normalises every way it can go wrong
 * into a {@link CalendarConnectionRevocationResult}.
 *
 * The shape check is not paranoia about our own adapter: the port is a
 * registration hole any caller can fill, and reading `.revoked` off whatever
 * comes back would turn a malformed adapter into an uncaught `TypeError`
 * thrown out of a delete or disconnect whose row is already written — a 500
 * for work that already happened. Anything that is not literally
 * `{ revoked: true }`, a local close or a well-formed failure is treated as a failure, so it
 * gets recorded rather than crashing.
 *
 * @param input - Port, connection id and provider — see {@link AskPortToRevokeInput}.
 * @returns A well-formed outcome, always. Never throws.
 *
 * @example
 * ```ts
 * const outcome = await askPortToRevoke({
 *     port: getCalendarConnectionRevocationPort(),
 *     connectionId,
 *     provider: OccupancySourceEnum.GOOGLE_CALENDAR
 * });
 * ```
 */
export async function askPortToRevoke(
    input: AskPortToRevokeInput
): Promise<CalendarConnectionRevocationResult> {
    const { port, ...request } = input;

    if (port === undefined) {
        return { revoked: false, reason: 'no revocation adapter registered' };
    }

    let raw: unknown;
    try {
        raw = await port.revoke(request);
    } catch (error) {
        return {
            revoked: false,
            reason: `adapter threw: ${describeThrown(error)}`
        };
    }

    if (typeof raw !== 'object' || raw === null) {
        return { revoked: false, reason: 'adapter returned a malformed result' };
    }

    const result = raw as Partial<{ revoked: unknown; closedLocally: unknown; reason: unknown }>;
    if (result.revoked === true) {
        return { revoked: true };
    }
    if (result.revoked === false) {
        const reason = typeof result.reason === 'string' ? result.reason : 'adapter gave no reason';
        return result.closedLocally === true
            ? { revoked: false, closedLocally: true, reason }
            : { revoked: false, reason };
    }
    return { revoked: false, reason: 'adapter returned a malformed result' };
}
