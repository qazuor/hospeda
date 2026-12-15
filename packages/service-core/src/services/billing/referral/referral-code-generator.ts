import { randomInt } from 'node:crypto';

/**
 * Alphabet of a generated referral code (HOS-3054 spec §7.2): uppercase base32
 * style, with the characters people misread removed — no `0`/`O`, no `1`/`I`/`L`.
 * That leaves 23 letters and 8 digits (31 symbols). Every symbol is in
 * `ReferralCodeValueSchema`'s `[A-Z0-9]`, so a generated code always validates.
 */
export const REFERRAL_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' as const;

/** Length of a generated referral code (spec §7.2). 31^8 ≈ 8.5e11 codes. */
export const REFERRAL_CODE_LENGTH = 8 as const;

/**
 * Draws a fresh opaque referral code from a CSPRNG.
 *
 * `randomInt` rejects out-of-range draws internally, so every symbol is
 * uniformly distributed (no modulo bias). The code carries nothing about the
 * user: it is never derived from `users.slug`, which leaks the name or email.
 *
 * @returns An object with the new `code`
 */
export function generateReferralCode(): { readonly code: string } {
    let code = '';
    for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) {
        code += REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)];
    }
    return { code };
}
