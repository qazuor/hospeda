/**
 * @file auth-instance.test.ts
 * @description `getAuthForSurface` picks the Better Auth instance of a surface
 * (HOS-2766 T-008). Only the web instance exists until PR 2.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const webAuth = vi.hoisted(() => ({ id: 'web-auth-instance' }));
const getAuth = vi.hoisted(() => vi.fn(() => webAuth));

vi.mock('../../src/lib/auth', () => ({ getAuth }));

import { getAuthForSurface } from '../../src/lib/auth-instance';

describe('getAuthForSurface', () => {
    beforeEach(() => {
        getAuth.mockClear();
    });

    it('returns the web instance for the web surface', () => {
        // Arrange / Act
        const instance = getAuthForSurface({ surface: 'web' });

        // Assert
        expect(instance).toBe(webAuth);
        expect(getAuth).toHaveBeenCalledTimes(1);
    });

    it('refuses the admin surface until its instance exists (PR 2)', () => {
        // Arrange / Act / Assert
        expect(() => getAuthForSurface({ surface: 'admin' })).toThrow(/admin/);
        expect(getAuth).not.toHaveBeenCalled();
    });
});
