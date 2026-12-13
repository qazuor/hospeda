/**
 * @file auth-instance.test.ts
 * @description `getAuthForSurface` picks the Better Auth instance of a surface
 * (HOS-2766 T-008; the admin branch since T-027).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const webAuth = vi.hoisted(() => ({ id: 'web-auth-instance' }));
const getAuth = vi.hoisted(() => vi.fn(() => webAuth));
const adminAuth = vi.hoisted(() => ({ id: 'admin-auth-instance' }));
const getAdminAuth = vi.hoisted(() => vi.fn(() => adminAuth));

vi.mock('../../src/lib/auth', () => ({ getAuth }));
vi.mock('../../src/lib/auth-admin', () => ({ getAdminAuth }));

import { getAuthForSurface } from '../../src/lib/auth-instance';

describe('getAuthForSurface', () => {
    beforeEach(() => {
        getAuth.mockClear();
        getAdminAuth.mockClear();
    });

    it('returns the web instance for the web surface', () => {
        // Arrange / Act
        const instance = getAuthForSurface({ surface: 'web' });

        // Assert
        expect(instance).toBe(webAuth);
        expect(getAuth).toHaveBeenCalledTimes(1);
        expect(getAdminAuth).not.toHaveBeenCalled();
    });

    it('returns the admin instance for the admin surface', () => {
        // Arrange / Act
        const instance = getAuthForSurface({ surface: 'admin' });

        // Assert
        expect(instance).toBe(adminAuth);
        expect(getAdminAuth).toHaveBeenCalledTimes(1);
        expect(getAuth).not.toHaveBeenCalled();
    });
});
