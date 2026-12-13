/**
 * @file sign-out.test.ts
 * @description HOS-2756 AC-15: `signOutFromNavigation` drops the pending-items
 * snapshot before leaving, and still goes home.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const signOutMock = vi.fn();

vi.mock('../../../src/lib/auth-cache', () => ({ clearCachedAuthMe: vi.fn() }));
vi.mock('../../../src/lib/analytics/umami-client', () => ({ resetUser: vi.fn() }));
vi.mock('../../../src/lib/theme', () => ({ clearThemeSyncMarker: vi.fn() }));
vi.mock('../../../src/lib/auth-client', () => ({ signOut: () => signOutMock() }));

import { signOutFromNavigation } from '../../../src/lib/navigation/sign-out';
import { PENDING_ITEMS_CACHE_KEY } from '../../../src/lib/pending-items-cache';

describe('signOutFromNavigation', () => {
    beforeEach(() => {
        signOutMock.mockReset();
        sessionStorage.clear();
    });

    it('removes the pending-items snapshot and lands on home', async () => {
        sessionStorage.setItem(PENDING_ITEMS_CACHE_KEY, '{"total":2}');
        signOutMock.mockResolvedValue({ data: {}, error: null });
        const original = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: { href: 'http://localhost/es/mi-cuenta/' }
        });

        try {
            await signOutFromNavigation({ locale: 'es' });

            expect(sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY)).toBeNull();
            expect(window.location.href).toBe('/es/');
        } finally {
            Object.defineProperty(window, 'location', { configurable: true, value: original });
        }
    });
});
