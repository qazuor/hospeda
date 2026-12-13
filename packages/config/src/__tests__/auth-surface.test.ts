/**
 * HOS-2766 — shared vocabulary for the two Better Auth surfaces (web, admin).
 */

import { describe, expect, it } from 'vitest';
import {
    ADMIN_AUTH_BASE_PATH,
    AUTH_SURFACE_HEADER,
    AUTH_SURFACES,
    type AuthSurface,
    WEB_AUTH_BASE_PATH
} from '../auth-surface.js';
import * as configIndex from '../index.js';

describe('auth-surface vocabulary', () => {
    it('lists exactly the web and admin surfaces, in that order', () => {
        // Arrange
        const expected: readonly AuthSurface[] = ['web', 'admin'];

        // Act / Assert
        expect(AUTH_SURFACES).toEqual(expected);
    });

    it('names the surface header in lowercase (HTTP header lookups are case-insensitive)', () => {
        expect(AUTH_SURFACE_HEADER).toBe('x-hospeda-surface');
    });

    it('keeps the web base path unchanged and gives admin its own', () => {
        expect(WEB_AUTH_BASE_PATH).toBe('/api/auth');
        expect(ADMIN_AUTH_BASE_PATH).toBe('/api/admin-auth');
        expect(ADMIN_AUTH_BASE_PATH).not.toBe(WEB_AUTH_BASE_PATH);
    });

    it('is re-exported from the package index', () => {
        expect(configIndex.AUTH_SURFACES).toBe(AUTH_SURFACES);
        expect(configIndex.AUTH_SURFACE_HEADER).toBe(AUTH_SURFACE_HEADER);
        expect(configIndex.WEB_AUTH_BASE_PATH).toBe(WEB_AUTH_BASE_PATH);
        expect(configIndex.ADMIN_AUTH_BASE_PATH).toBe(ADMIN_AUTH_BASE_PATH);
    });
});
