/**
 * Maps an admin sign-in failure to an i18n key (HOS-2766, spec §6.11).
 *
 * The admin login (`routes/auth/signin.tsx`) hands this to `SignInForm`'s
 * `resolveErrorMessage`, so the user reads a translated message instead of the
 * raw Better Auth / API text. Two error shapes reach it from the auth client:
 *
 * - Better Auth errors are flat: `{ status, code, message }`.
 * - The API's lockout (`routes/auth/handler.ts`) answers
 *   `{ success: false, error: { code: 'ACCOUNT_LOCKED', message, retryAfter } }`,
 *   which the client spreads, so the code sits one level down under `error`.
 *
 * `ACCOUNT_DELETED` deliberately maps to `invalidCredentials`: telling a
 * visitor that an account existed and was deleted reveals that it existed.
 *
 * @module lib/auth-signin-errors
 */

/** Prefix of every admin sign-in error key. */
const ERROR_KEY_PREFIX = 'admin-pages.auth.signin.errors';

/** The i18n keys this mapper can return. */
export type AdminSignInErrorKey =
    | 'admin-pages.auth.signin.errors.invalidCredentials'
    | 'admin-pages.auth.signin.errors.accountLocked'
    | 'admin-pages.auth.signin.errors.rateLimited'
    | 'admin-pages.auth.signin.errors.banned'
    | 'admin-pages.auth.signin.errors.emailNotVerified'
    | 'admin-pages.auth.signin.errors.generic';

/** The part of an error body the mapper reads (flat or nested under `error`). */
interface SignInErrorBody {
    readonly code?: string;
    readonly message?: string;
    readonly retryAfter?: number;
}

/**
 * A sign-in error as the auth client returns it. Structurally compatible with
 * `SignInForm`'s `resolveErrorMessage` argument (`{ status, code, message }`).
 */
export interface AdminSignInErrorInput extends SignInErrorBody {
    readonly status?: number;
    /** The API body's own `error` object (the lockout response). */
    readonly error?: SignInErrorBody;
}

/** The lockout key: the only one that ships `_one`/`_other` plural forms. */
type AdminSignInLockedKey = 'admin-pages.auth.signin.errors.accountLocked';

/**
 * Result of {@link resolveAdminSignInError}. Discriminated on `params`: only
 * `accountLocked` carries `minutes`, and it must be rendered with `tPlural`
 * (its locale entries are `accountLocked_one`/`accountLocked_other`).
 */
export type AdminSignInErrorMessage =
    | {
          readonly key: Exclude<AdminSignInErrorKey, AdminSignInLockedKey>;
          readonly params?: undefined;
      }
    | {
          readonly key: AdminSignInLockedKey;
          readonly params: { readonly minutes: number };
      };

/** Matches the minutes in the lockout message ("…try again in 14 minutes…"). */
const MINUTES_IN_MESSAGE = /(\d+)\s*minute/i;

/**
 * Reads the remaining lockout minutes, or `null` when they are unknown.
 *
 * @param params - RO: `{ body }` with the lockout's `retryAfter`/`message`.
 * @returns Whole minutes (at least 1), or `null`.
 */
const readLockoutMinutes = ({ body }: { readonly body: SignInErrorBody }): number | null => {
    if (typeof body.retryAfter === 'number' && body.retryAfter > 0) {
        return Math.max(1, Math.ceil(body.retryAfter / 60));
    }
    const match = body.message ? MINUTES_IN_MESSAGE.exec(body.message) : null;
    const minutes = match?.[1] ? Number.parseInt(match[1], 10) : Number.NaN;
    return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
};

/**
 * Resolves the i18n key (and params) for an admin sign-in error.
 *
 * | Response | Key |
 * |---|---|
 * | `INVALID_EMAIL_OR_PASSWORD` | `invalidCredentials` |
 * | `ACCOUNT_LOCKED` (lockout) | `accountLocked` with minutes; `rateLimited` if the minutes are unknown |
 * | 429 with no other code (Better Auth rate limit) | `rateLimited` |
 * | `BANNED_USER` | `banned` |
 * | `EMAIL_NOT_VERIFIED` | `emailNotVerified` |
 * | `ACCOUNT_DELETED` | `invalidCredentials` |
 * | anything else | `generic` |
 *
 * @param params - RO: `{ error }` as the auth client returned it.
 * @returns The key to translate and its params.
 *
 * @example
 * ```ts
 * resolveAdminSignInError({ error: { status: 403, code: 'BANNED_USER' } });
 * // => { key: 'admin-pages.auth.signin.errors.banned' }
 * ```
 */
export const resolveAdminSignInError = ({
    error
}: {
    readonly error: AdminSignInErrorInput;
}): AdminSignInErrorMessage => {
    const nested = error.error ?? {};
    const code = error.code ?? nested.code;

    switch (code) {
        case 'INVALID_EMAIL_OR_PASSWORD':
        case 'ACCOUNT_DELETED':
            return { key: `${ERROR_KEY_PREFIX}.invalidCredentials` };
        case 'BANNED_USER':
            return { key: `${ERROR_KEY_PREFIX}.banned` };
        case 'EMAIL_NOT_VERIFIED':
            return { key: `${ERROR_KEY_PREFIX}.emailNotVerified` };
        case 'ACCOUNT_LOCKED': {
            const minutes =
                readLockoutMinutes({ body: nested }) ??
                readLockoutMinutes({
                    body: { retryAfter: error.retryAfter, message: error.message }
                });
            return minutes === null
                ? { key: `${ERROR_KEY_PREFIX}.rateLimited` }
                : { key: `${ERROR_KEY_PREFIX}.accountLocked`, params: { minutes } };
        }
        default:
            break;
    }

    if (error.status === 429) {
        return { key: `${ERROR_KEY_PREFIX}.rateLimited` };
    }
    return { key: `${ERROR_KEY_PREFIX}.generic` };
};
