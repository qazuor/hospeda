/**
 * Shared harness of the dual Better Auth instance integration suites
 * (HOS-2766 §9.2): `dual-instance-sessions.test.ts` and
 * `dual-instance-guards.test.ts`.
 *
 * Everything goes through `app.request(...)` against the REAL mounted routes
 * (`/api/auth/*` for the web, `/api/admin-auth/*` for the admin, `/api/v1/*`
 * with the surface header), so the builders, the mount, the instance choice
 * and the middlewares are the production ones. A {@link Jar} plays one
 * browser: both apps share it, exactly as the web and the admin share one
 * cookie jar on `localhost` (AC-16).
 *
 * Not a test file: `integration-suite.ts` only collects `*.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    ADMIN_AUTH_BASE_PATH,
    AUTH_SURFACE_HEADER,
    type AuthSurface,
    resolveAuthCookiePrefix,
    WEB_AUTH_BASE_PATH
} from '@repo/config';
import { and, eq, sessions, userRole, users } from '@repo/db';
import type { RoleEnum } from '@repo/schemas';
import { expect } from 'vitest';
import { getAuth, resetAuth } from '../../../src/lib/auth';
import { getAdminAuth, resetAdminAuth } from '../../../src/lib/auth-admin';
import type { AppOpenAPI } from '../../../src/types';
import { env } from '../../../src/utils/env';
import { forceVerifyEmail } from '../../e2e/helpers/auth-helpers';
import { testDb } from '../../e2e/setup/test-database';

/** Generated per run: a literal password trips the pre-commit secret scan. */
export const TEST_PASSWORD = `Pw-${randomUUID()}-Aa1!`;

/** Origin each app's browser sends (Better Auth's CSRF check needs a trusted one). */
export const originOf = ({ surface }: { readonly surface: AuthSurface }): string =>
    new URL(
        surface === 'admin'
            ? (process.env.HOSPEDA_ADMIN_URL ?? 'http://localhost:3000')
            : (process.env.HOSPEDA_SITE_URL ?? 'http://localhost:4321')
    ).origin;

/** Mount path of each surface's Better Auth instance. */
export const basePathOf = ({ surface }: { readonly surface: AuthSurface }): string =>
    surface === 'admin' ? ADMIN_AUTH_BASE_PATH : WEB_AUTH_BASE_PATH;

/** Cookie prefix of a surface in the running deployment (`better-auth` / `hospeda-admin` locally). */
export const cookiePrefixOf = ({ surface }: { readonly surface: AuthSurface }): string =>
    resolveAuthCookiePrefix({ deployEnv: env.HOSPEDA_DEPLOY_ENV, surface });

/** Strips Better Auth's `__Secure-` name prefix. */
const bareName = (name: string): string => name.replace(/^__Secure-/, '');

/** True when a cookie name belongs to the given surface. */
export const isCookieOf = ({
    name,
    surface
}: {
    readonly name: string;
    readonly surface: AuthSurface;
}): boolean => bareName(name).startsWith(`${cookiePrefixOf({ surface })}.`);

/**
 * A minimal browser cookie jar: keeps `name=value`, drops a cookie on an
 * empty value, `Max-Age=0` or an `Expires` in the past. Path and domain are
 * ignored on purpose (one host, every path).
 */
export class Jar {
    private readonly cookies = new Map<string, string>();

    /** Applies every `Set-Cookie` of a response. */
    absorb({ response }: { readonly response: Response }): void {
        for (const line of response.headers.getSetCookie()) {
            const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
            const separator = pair.indexOf('=');
            const name = pair.slice(0, separator);
            const value = pair.slice(separator + 1);
            const expired = attributes.some((attribute) => {
                const [key = '', raw = ''] = attribute.split('=');
                if (key.toLowerCase() === 'max-age') return Number(raw) <= 0;
                if (key.toLowerCase() === 'expires') return new Date(raw).getTime() <= Date.now();
                return false;
            });
            if (value === '' || expired) this.cookies.delete(name);
            else this.cookies.set(name, value);
        }
    }

    /** The `Cookie` header this browser sends. */
    header(): string {
        return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }

    /** Cookie names currently held. */
    names(): readonly string[] {
        return [...this.cookies.keys()];
    }

    /** Value of the cookie whose bare name ends with `suffix` for a surface. */
    valueOf({
        surface,
        suffix
    }: {
        readonly surface: AuthSurface;
        readonly suffix: 'session_token' | 'session_data';
    }): string | undefined {
        const entry = [...this.cookies].find(
            ([name]) => isCookieOf({ name, surface }) && bareName(name).endsWith(`.${suffix}`)
        );
        return entry?.[1];
    }

    /** Removes every cookie of a surface whose bare name ends with `suffix`. */
    drop({
        surface,
        suffix
    }: {
        readonly surface: AuthSurface;
        readonly suffix: 'session_token' | 'session_data';
    }): void {
        for (const name of this.names()) {
            if (isCookieOf({ name, surface }) && bareName(name).endsWith(`.${suffix}`)) {
                this.cookies.delete(name);
            }
        }
    }

    /** Sets one cookie by hand (a forged or renamed cookie). */
    set({ name, value }: { readonly name: string; readonly value: string }): void {
        this.cookies.set(name, value);
    }
}

/** The harness bound to one `initApp()` instance. */
export interface DualInstanceHarness {
    readonly createVerifiedUser: (input: { readonly label: string }) => Promise<{
        readonly email: string;
        readonly userId: string;
    }>;
    readonly signIn: (input: {
        readonly jar: Jar;
        readonly surface: AuthSurface;
        readonly email: string;
        readonly password?: string;
    }) => Promise<Response>;
    readonly signOut: (input: {
        readonly jar: Jar;
        readonly surface: AuthSurface;
    }) => Promise<Response>;
    readonly me: (input: {
        readonly jar: Jar;
        readonly surface: AuthSurface;
    }) => Promise<{ readonly isAuthenticated: boolean; readonly actorId: string | null }>;
    readonly getSession: (input: {
        readonly cookie: string;
        readonly surface: AuthSurface;
    }) => Promise<{ readonly status: number; readonly body: unknown }>;
    readonly adminApi: (input: {
        readonly jar: Jar;
        readonly path: string;
        readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
        readonly body?: unknown;
        readonly extraHeaders?: Readonly<Record<string, string>>;
    }) => Promise<Response>;
}

/**
 * Builds the request helpers over an app.
 *
 * @param input - `{ app }`, the app under test.
 * @returns {@link DualInstanceHarness}
 */
export function createDualInstanceHarness({
    app
}: {
    readonly app: AppOpenAPI;
}): DualInstanceHarness {
    let counter = 0;
    const baseHeaders = ({ surface }: { readonly surface: AuthSurface }) => ({
        'content-type': 'application/json',
        'user-agent': 'vitest',
        origin: originOf({ surface })
    });

    return {
        async createVerifiedUser({ label }) {
            counter += 1;
            const email = `test-dual-${label}-${Date.now()}-${counter}@example.com`;
            const res = await app.request(`${WEB_AUTH_BASE_PATH}/sign-up/email`, {
                method: 'POST',
                headers: baseHeaders({ surface: 'web' }),
                body: JSON.stringify({ email, password: TEST_PASSWORD, name: `Dual ${label}` })
            });
            expect(res.status).toBeLessThan(400);
            await forceVerifyEmail({ email });
            const rows = await testDb
                .getDb()
                .select({ id: users.id })
                .from(users)
                .where(eq(users.email, email));
            const userId = rows[0]?.id;
            if (!userId) throw new Error(`user ${email} was not created`);
            return { email, userId };
        },

        async signIn({ jar, surface, email, password = TEST_PASSWORD }) {
            const response = await app.request(`${basePathOf({ surface })}/sign-in/email`, {
                method: 'POST',
                headers: { ...baseHeaders({ surface }), cookie: jar.header() },
                body: JSON.stringify({ email, password })
            });
            jar.absorb({ response });
            return response;
        },

        async signOut({ jar, surface }) {
            const response = await app.request(`${basePathOf({ surface })}/sign-out`, {
                method: 'POST',
                headers: { ...baseHeaders({ surface }), cookie: jar.header() },
                body: '{}'
            });
            jar.absorb({ response });
            return response;
        },

        async me({ jar, surface }) {
            const res = await app.request('/api/v1/public/auth/me', {
                method: 'GET',
                headers: {
                    'user-agent': 'vitest',
                    cookie: jar.header(),
                    ...(surface === 'admin' ? { [AUTH_SURFACE_HEADER]: 'admin' } : {})
                }
            });
            const body = (await res.json()) as {
                data?: { isAuthenticated?: boolean; actor?: { id?: string } };
            };
            const isAuthenticated = body.data?.isAuthenticated === true;
            return {
                isAuthenticated,
                actorId: isAuthenticated ? (body.data?.actor?.id ?? null) : null
            };
        },

        async getSession({ cookie, surface }) {
            const res = await app.request(`${basePathOf({ surface })}/get-session`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', origin: originOf({ surface }), cookie }
            });
            const text = await res.text();
            return { status: res.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
        },

        async adminApi({ jar, path, method = 'GET', body, extraHeaders = {} }) {
            return app.request(path, {
                method,
                headers: {
                    ...baseHeaders({ surface: 'admin' }),
                    cookie: jar.header(),
                    ...extraHeaders
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) })
            });
        }
    };
}

/** Grants a role straight in `user_role` (the hat the actor middleware reads). */
export async function grantRole({
    userId,
    role
}: {
    readonly userId: string;
    readonly role: RoleEnum;
}): Promise<void> {
    await testDb.getDb().insert(userRole).values({ userId, role }).onConflictDoNothing();
}

/** Session rows of a user, optionally of one surface. */
export async function sessionRowsOf({
    userId,
    surface
}: {
    readonly userId: string;
    readonly surface?: AuthSurface;
}): Promise<ReadonlyArray<{ readonly id: string; readonly surface: string }>> {
    return testDb
        .getDb()
        .select({ id: sessions.id, surface: sessions.surface })
        .from(sessions)
        .where(
            surface
                ? and(eq(sessions.userId, userId), eq(sessions.surface, surface))
                : eq(sessions.userId, userId)
        )
        .orderBy(sessions.createdAt);
}

/** Names of the cookies a response sets. */
export const setCookieNamesOf = ({ response }: { readonly response: Response }): string[] =>
    response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf('=')));

/**
 * Rebuilds both Better Auth singletons with `useSecureCookies` on or off.
 *
 * The builders derive `useSecureCookies` from `env.NODE_ENV === 'production'`
 * (as in production), so the secure variant flips `env.NODE_ENV` ONLY while
 * the two instances are built and restores it before any request runs:
 * request-time code (mock actors, logging, lockout) still sees `test`. Building
 * under `production` also sets the production cookie domain and trusted-origin
 * list on the instances, which a single-host jar does not read.
 *
 * @param input - `{ useSecureCookies }`
 */
export function rebuildAuthInstances({
    useSecureCookies
}: {
    readonly useSecureCookies: boolean;
}): void {
    const original = env.NODE_ENV;
    resetAuth();
    resetAdminAuth();
    try {
        env.NODE_ENV = useSecureCookies ? 'production' : 'test';
        getAuth();
        getAdminAuth();
    } finally {
        env.NODE_ENV = original;
    }
}
