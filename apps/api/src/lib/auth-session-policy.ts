/**
 * @file auth-session-policy.ts
 * @description Session lifetime of each surface (HOS-4417).
 *
 * The web and the admin have separate Better Auth instances, so each one gets
 * its own policy. Changing one never changes the other.
 */

/** One hour in seconds. */
const HOUR = 60 * 60;

/** The Better Auth `session` options that differ between surfaces. */
export interface SessionPolicy {
    /** Lifetime of a session in seconds. */
    readonly expiresIn: number;
    /** Age in seconds after which using a session renews it. */
    readonly updateAge: number;
    /** `true` keeps the original expiry however much the session is used. */
    readonly disableSessionRefresh: boolean;
    /** Signed copy of the session kept in a cookie to skip the database read. */
    readonly cookieCache: {
        readonly enabled: boolean;
        readonly maxAge: number;
    };
}

/** Web: 7 days, renewed daily with use, 5 minutes of cookie cache. */
export const WEB_SESSION_POLICY: SessionPolicy = {
    expiresIn: 7 * 24 * HOUR,
    updateAge: 24 * HOUR,
    disableSessionRefresh: false,
    cookieCache: { enabled: true, maxAge: 5 * 60 }
};

/**
 * Admin panel: 12 hours from sign-in, never renewed.
 *
 * There is no cookie cache, so every request reads the session row and a
 * revoked session stops working at once. `updateAge` is inert while
 * `disableSessionRefresh` is on. Sessions opened before this policy keep the
 * expiry stored in their row.
 */
export const ADMIN_SESSION_POLICY: SessionPolicy = {
    expiresIn: 12 * HOUR,
    updateAge: 12 * HOUR,
    disableSessionRefresh: true,
    cookieCache: { enabled: false, maxAge: 0 }
};
