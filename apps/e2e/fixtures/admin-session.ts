import type { BrowserContext, Page } from '@playwright/test';
import { type CreatedUser, signInAdminSurface } from './api-helpers.ts';

/**
 * Admin panel session fixtures (HOS-2766).
 *
 * Since HOS-2766 the admin panel has its own Better Auth instance
 * (`/api/admin-auth`, cookie prefix `hospeda-admin`), separate from the web's.
 * A web session cookie planted on the admin origin no longer signs anybody in:
 * the admin reads only its own cookie, and `/api/v1/admin/*` resolves a web
 * session as a guest. These helpers replace the per-spec `useAdminSession`
 * copies that used to plant `CreatedUser.sessionCookie` (the web session) on
 * the admin origin.
 */

const DEFAULT_ADMIN_URL = process.env.HOSPEDA_E2E_ADMIN_URL ?? 'http://localhost:18000';

/**
 * Plants a `name=value; name=value` cookie string on one origin of a browser
 * context. Values may contain `=` (they are already URL-decoded), so only the
 * first `=` splits name from value.
 *
 * @param input.context - Browser context that receives the cookies.
 * @param input.cookie - Cookie header string, as the API helpers return it.
 * @param input.url - Origin the cookies are scoped to.
 * @returns Nothing.
 */
export async function addSessionCookies(input: {
    readonly context: BrowserContext;
    readonly cookie: string;
    readonly url: string;
}): Promise<void> {
    const cookies = input.cookie
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .map((part) => {
            const eqIdx = part.indexOf('=');
            return {
                name: eqIdx === -1 ? part : part.slice(0, eqIdx),
                value: eqIdx === -1 ? '' : part.slice(eqIdx + 1),
                url: input.url
            };
        });
    await input.context.addCookies(cookies);
}

/**
 * Signs an account in on the ADMIN surface and plants that session on the
 * admin origin of the page's browser context, as the admin's own sign-in page
 * would. The context's web session, if any, is left untouched.
 *
 * Any account can hold an admin session; one without `ACCESS_PANEL_ADMIN` is
 * sent to the admin's `/auth/forbidden` page (D-8).
 *
 * @param input.page - Page whose context receives the admin session.
 * @param input.user - Account to sign in (email + password).
 * @param input.adminUrl - Admin origin (defaults to `HOSPEDA_E2E_ADMIN_URL`).
 * @param input.apiBaseUrl - API origin override for the sign-in call.
 * @returns The admin session cookie string, for direct `/api/v1/admin/*` calls.
 */
export async function useAdminSession(input: {
    readonly page: Page;
    readonly user: Pick<CreatedUser, 'email' | 'password'>;
    readonly adminUrl?: string;
    readonly apiBaseUrl?: string;
}): Promise<{ readonly adminCookie: string }> {
    const adminUrl = input.adminUrl ?? DEFAULT_ADMIN_URL;
    const adminCookie = await signInAdminSurface(
        { user: input.user },
        {
            adminBaseUrl: adminUrl,
            ...(input.apiBaseUrl ? { apiBaseUrl: input.apiBaseUrl } : {})
        }
    );
    await addSessionCookies({ context: input.page.context(), cookie: adminCookie, url: adminUrl });
    return { adminCookie };
}
