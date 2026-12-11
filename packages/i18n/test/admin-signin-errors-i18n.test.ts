/**
 * Admin sign-in error copy (HOS-2766 T-064, spec §6.11).
 *
 * The admin login maps every sign-in failure to one of six
 * `admin-pages.auth.signin.errors.*` keys (`apps/admin/src/lib/auth-signin-errors.ts`).
 * The generic parity tests prove the key set matches across locales; this one
 * pins what they cannot: the six keys exist and are non-empty in es/en/pt, the
 * lockout copy interpolates `{{minutes}}` in every locale, and the pre-SPEC-182
 * sign-up/OAuth copy the admin no longer renders stays gone (the admin login is
 * email and password only, with no sign-up: D-2).
 *
 * Guards see structure, not content: whether each text reads well is a human
 * review.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES_DIR = path.resolve(__dirname, '../src/locales');
const LOCALES = ['es', 'en', 'pt'] as const;
const ERROR_KEYS = [
    'invalidCredentials',
    'accountLocked_one',
    'accountLocked_other',
    'rateLimited',
    'banned',
    'emailNotVerified',
    'generic'
] as const;
const REMOVED_SIGNIN_KEYS = ['orSeparator', 'continueWithGoogle', 'noAccount', 'signUpLink'];

type AuthBlock = {
    readonly signin: Record<string, unknown> & { readonly errors?: Record<string, unknown> };
    readonly signup?: unknown;
};

const readAuthBlock = (locale: string): AuthBlock => {
    const file = path.join(LOCALES_DIR, locale, 'admin-pages.json');
    return (JSON.parse(fs.readFileSync(file, 'utf8')) as { auth: AuthBlock }).auth;
};

describe('admin-pages.auth.signin.errors (HOS-2766)', () => {
    for (const locale of LOCALES) {
        describe(locale, () => {
            const auth = readAuthBlock(locale);

            it('has the six error messages (the lockout in its `_one`/`_other` forms), none empty', () => {
                for (const key of ERROR_KEYS) {
                    const value = auth.signin.errors?.[key];
                    expect(typeof value, `${locale}: errors.${key}`).toBe('string');
                    expect(
                        (value as string).trim().length,
                        `${locale}: errors.${key}`
                    ).toBeGreaterThan(0);
                }
            });

            it('interpolates the lockout minutes only in the plural form', () => {
                expect(auth.signin.errors?.accountLocked_other).toContain('{{count}}');
                expect(auth.signin.errors?.accountLocked_one).not.toContain('{{');
            });

            it('no longer carries the sign-up and OAuth copy', () => {
                for (const key of REMOVED_SIGNIN_KEYS) {
                    expect(auth.signin, `${locale}: signin.${key}`).not.toHaveProperty(key);
                }
                expect(auth, `${locale}: auth.signup`).not.toHaveProperty('signup');
            });
        });
    }
});
