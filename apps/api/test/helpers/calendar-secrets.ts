/**
 * The four kinds of value a failed calendar query carries, and a check that none got out
 * (HOS-4082). Each one is distinct, so a leak says which value it was.
 */
import { inspect } from 'node:util';
import { DrizzleQueryError } from 'drizzle-orm';
import { expect } from 'vitest';

/** Synthetic values: account fingerprint, token, calendar address and encrypted text. */
export const CALENDAR_SECRETS = {
    fingerprint: 'b2'.repeat(32),
    token: 'ya29.synthetic-access-token',
    address: 'host.calendar@example.test',
    ciphertext: 'c3ludGhldGljLWNpcGhlcnRleHQ='
} as const;

/** SQLSTATE of {@link failedCalendarQuery}: what may be said about it. */
export const FAILED_QUERY_CODE = '40P01';

/** A failed query as Drizzle throws it: the values are in its message, params and cause. */
export function failedCalendarQuery(): DrizzleQueryError {
    const values = Object.values(CALENDAR_SECRETS);
    const detail = `Failing row contains (${values.join(', ')}).`;
    return new DrizzleQueryError(
        'update "accommodation_calendar_sync" set "a" = $1, "b" = $2, "c" = $3, "d" = $4',
        values,
        Object.assign(new Error(`deadlock detected: ${detail}`), {
            code: FAILED_QUERY_CODE,
            severity: 'ERROR',
            detail
        })
    );
}

/** Everything a value holds, with the message, stack, cause and own properties of errors. */
const fullText = (value: unknown): string =>
    inspect(value, {
        depth: null,
        showHidden: true,
        maxArrayLength: null,
        maxStringLength: null,
        breakLength: Number.POSITIVE_INFINITY
    });

/** Checks that a value holds none of the {@link CALENDAR_SECRETS}. */
export function expectNoCalendarSecret(value: unknown): void {
    const text = fullText(value);
    const leaked = Object.entries(CALENDAR_SECRETS)
        .filter(([, secret]) => text.includes(secret))
        .map(([kind]) => kind);
    expect(leaked).toEqual([]);
}

/** Checks that a value reports {@link failedCalendarQuery} by its code and nothing else. */
export function expectOnlyTheCode(value: unknown): void {
    expect(fullText(value)).toContain(FAILED_QUERY_CODE);
    expectNoCalendarSecret(value);
}
