/**
 * `signInAdminSurface` mints the ADMIN panel's session (HOS-2766 T-048).
 *
 * Since HOS-2766 the admin has its own Better Auth instance at
 * `/api/admin-auth` with the `hospeda-admin` cookie prefix. Every e2e spec that
 * drives the admin panel or `/api/v1/admin/*` depends on this fixture hitting
 * that instance and forwarding BOTH of its cookies, whatever their prefix.
 * The response is stubbed: what is pinned here is the request the fixture
 * sends and the cookie string it builds, not the API.
 */

import { ADMIN_AUTH_BASE_PATH } from '@repo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signInAdminSurface } from '../../fixtures/api-helpers.ts';

const API = 'http://api.test';
const ADMIN = 'http://admin.test';

/** A sign-in response that sets the admin instance's two session cookies. */
function adminSignInResponse(): Response {
    const headers = new Headers();
    headers.append(
        'set-cookie',
        'hospeda-admin.session_token=tok%3Den; Path=/; HttpOnly; SameSite=Lax'
    );
    headers.append(
        'set-cookie',
        'hospeda-admin.session_data=data123; Max-Age=300; Path=/; HttpOnly; SameSite=Lax'
    );
    return new Response('{}', { status: 200, headers });
}

describe('signInAdminSurface', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('posts to the admin instance with the admin origin and keeps both hospeda-admin cookies', async () => {
        // Arrange
        const fetchMock = vi.fn(async () => adminSignInResponse());
        vi.stubGlobal('fetch', fetchMock);

        // Act
        const cookie = await signInAdminSurface(
            { user: { email: 'staff@hospeda-test.local', password: 'pw' } },
            { apiBaseUrl: API, adminBaseUrl: ADMIN }
        );

        // Assert
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`${API}${ADMIN_AUTH_BASE_PATH}/sign-in/email`);
        expect(url).toContain('/api/admin-auth/');
        expect((init.headers as Record<string, string>).Origin).toBe(ADMIN);
        expect(cookie).toBe(
            'hospeda-admin.session_token=tok=en; hospeda-admin.session_data=data123'
        );
    });

    it('throws with the status when the admin instance refuses the sign-in', async () => {
        // Arrange
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('banned', { status: 403 }))
        );

        // Act + Assert
        await expect(
            signInAdminSurface(
                { user: { email: 'x@hospeda-test.local', password: 'pw' } },
                { apiBaseUrl: API, adminBaseUrl: ADMIN }
            )
        ).rejects.toThrow(/signInAdminSurface: sign-in failed 403/);
    });

    it('throws when the response sets no cookie', async () => {
        // Arrange
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('{}', { status: 200 }))
        );

        // Act + Assert
        await expect(
            signInAdminSurface(
                { user: { email: 'x@hospeda-test.local', password: 'pw' } },
                { apiBaseUrl: API, adminBaseUrl: ADMIN }
            )
        ).rejects.toThrow(/missing session cookie/);
    });
});
