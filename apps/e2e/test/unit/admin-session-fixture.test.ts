/**
 * The shared admin-session fixture (HOS-2766 T-049).
 *
 * `useAdminSession` must plant the ADMIN surface's session (never the web one)
 * on the admin origin, and `addSessionCookies` must keep `=` inside values.
 * Playwright's context and the sign-in response are stubbed.
 */

import type { BrowserContext, Page } from '@playwright/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addSessionCookies, useAdminSession } from '../../fixtures/admin-session.ts';

/** Minimal context stub that records what `addCookies` received. */
function fakeContext(): { context: BrowserContext; added: unknown[] } {
    const added: unknown[] = [];
    const context = {
        addCookies: async (cookies: unknown[]) => {
            added.push(...cookies);
        }
    } as unknown as BrowserContext;
    return { context, added };
}

describe('addSessionCookies', () => {
    it('splits on the first = only and scopes every cookie to the url', async () => {
        // Arrange
        const { context, added } = fakeContext();

        // Act
        await addSessionCookies({
            context,
            cookie: 'hospeda-admin.session_token=abc=def; hospeda-admin.session_data=x',
            url: 'http://admin.test'
        });

        // Assert
        expect(added).toEqual([
            { name: 'hospeda-admin.session_token', value: 'abc=def', url: 'http://admin.test' },
            { name: 'hospeda-admin.session_data', value: 'x', url: 'http://admin.test' }
        ]);
    });
});

describe('useAdminSession', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('signs in on /api/admin-auth and plants only that session on the admin origin', async () => {
        // Arrange
        const headers = new Headers();
        headers.append('set-cookie', 'hospeda-admin.session_token=t; Path=/; HttpOnly');
        const fetchMock = vi.fn(async () => new Response('{}', { status: 200, headers }));
        vi.stubGlobal('fetch', fetchMock);
        const { context, added } = fakeContext();
        const page = { context: () => context } as unknown as Page;

        // Act
        const { adminCookie } = await useAdminSession({
            page,
            user: { email: 'a@hospeda-test.local', password: 'pw' },
            adminUrl: 'http://admin.test',
            apiBaseUrl: 'http://api.test'
        });

        // Assert
        const [url] = fetchMock.mock.calls[0] as unknown as [string];
        expect(url).toBe('http://api.test/api/admin-auth/sign-in/email');
        expect(adminCookie).toBe('hospeda-admin.session_token=t');
        expect(added).toEqual([
            { name: 'hospeda-admin.session_token', value: 't', url: 'http://admin.test' }
        ]);
    });
});
