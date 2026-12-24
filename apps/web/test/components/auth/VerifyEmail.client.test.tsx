/**
 * @file VerifyEmail.client.test.tsx
 * @description HOS-1206 regression: verifying the email signs the visitor in
 * (`autoSignInAfterVerification` in the API), so the guest `/auth/me`
 * snapshot cached in this tab must be dropped before the redirect. Otherwise
 * a session-blind target page trusts it and paints the visitor as anonymous.
 */

import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VerifyEmail } from '../../../src/components/auth/VerifyEmail.client';

vi.mock('../../../src/components/auth/VerifyEmail.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

// Like the real `createTranslations`, every call returns a NEW `t` function.
vi.mock('../../../src/lib/i18n', () => ({
    createTranslations: () => ({
        t: (key: string, fallback?: string): string => fallback ?? key
    })
}));

const verifyEmailMock = vi.fn();
vi.mock('../../../src/lib/auth-client', () => ({
    verifyEmail: (...args: unknown[]) => verifyEmailMock(...args)
}));

const GUEST_SNAPSHOT = JSON.stringify({
    isAuthenticated: false,
    user: null,
    permissions: [],
    roles: [],
    cachedAt: Date.now()
});

function renderIsland() {
    return render(
        <VerifyEmail
            locale="es"
            token="tok-123"
            redirectTo="/es/alojamientos/"
            signInHref="/es/auth/signin/"
            // Long enough that the redirect never fires inside the test.
            redirectDelay={60_000}
        />
    );
}

describe('VerifyEmail invalidates the cached /auth/me snapshot (HOS-1206)', () => {
    beforeEach(() => {
        verifyEmailMock.mockReset();
        sessionStorage.clear();
        sessionStorage.setItem('authMeSnapshot', GUEST_SNAPSHOT);
    });

    it('drops the guest snapshot once verification succeeds (the visitor is now signed in)', async () => {
        // Arrange
        verifyEmailMock.mockResolvedValue({ data: { status: true } });

        // Act
        renderIsland();

        // Assert
        await waitFor(() => expect(verifyEmailMock).toHaveBeenCalledWith({ token: 'tok-123' }));
        await waitFor(() => expect(sessionStorage.getItem('authMeSnapshot')).toBeNull());
    });

    it('keeps the snapshot when verification fails (no session was created)', async () => {
        // Arrange
        verifyEmailMock.mockResolvedValue({ error: { message: 'INVALID_TOKEN' } });

        // Act
        const { findByText } = renderIsland();

        // Assert
        await findByText(/INVALID_TOKEN|verificación falló/);
        expect(sessionStorage.getItem('authMeSnapshot')).toBe(GUEST_SNAPSHOT);
    });

    it('posts the token exactly once however often the island re-renders (HOS-3198)', async () => {
        // Arrange: a consumed token is rejected on the second post, so a re-run
        // of the effect would flip a verified email to the error state.
        verifyEmailMock
            .mockResolvedValueOnce({ data: { status: true } })
            .mockResolvedValue({ error: { message: 'INVALID_TOKEN' } });

        // Act
        const view = renderIsland();
        for (let tick = 0; tick < 5; tick++) {
            view.rerender(
                <VerifyEmail
                    locale="es"
                    token="tok-123"
                    redirectTo="/es/alojamientos/"
                    signInHref="/es/auth/signin/"
                    redirectDelay={60_000}
                />
            );
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        }

        // Assert
        expect(verifyEmailMock).toHaveBeenCalledTimes(1);
        expect(view.queryByText(/INVALID_TOKEN|verificación falló/)).toBeNull();
    });
});
