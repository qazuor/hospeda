/**
 * short-code.ts
 *
 * The readable code a guest shows at the door (HOS-2275; no QR in this stage,
 * that is HOS-2276). Eight characters from an alphabet with no look-alikes
 * (no `0/O`, no `1/I`), so it survives being read aloud or typed from a phone.
 *
 * @module venue-reservation/short-code
 */

import { randomInt } from 'node:crypto';
import { VENUE_RESERVATION_SHORT_CODE_LENGTH } from '@repo/schemas';

/** 32 symbols: `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `I`, `O`, `0`, `1`). */
export const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates one random short code. Uniqueness is NOT promised here: the table
 * has a unique index and the caller retries on a collision.
 *
 * @param params.random - Index source, `[0, max)`. Injectable for tests.
 */
export function generateShortCode({
    random = (max: number) => randomInt(max)
}: {
    readonly random?: (max: number) => number;
} = {}): string {
    let code = '';
    for (let i = 0; i < VENUE_RESERVATION_SHORT_CODE_LENGTH; i++) {
        code += SHORT_CODE_ALPHABET[random(SHORT_CODE_ALPHABET.length)];
    }
    return code;
}
