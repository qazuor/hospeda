/**
 * HOS-955 — staging and production must not share a session-cookie name.
 *
 * Both environments scope the cookie to the apex `hospeda.com.ar`, so the
 * NAME is the only thing that keeps them apart in the browser's cookie jar.
 */

import { describe, expect, it } from 'vitest';
import {
    ADMIN_AUTH_COOKIE_PREFIX,
    DEFAULT_AUTH_COOKIE_PREFIX,
    getAuthSessionCookieNames,
    resolveAuthCookiePrefix,
    STAGING_ADMIN_AUTH_COOKIE_PREFIX,
    STAGING_AUTH_COOKIE_PREFIX
} from '../auth-session-cookie.js';

describe('resolveAuthCookiePrefix', () => {
    it('gives staging (preview) its own prefix', () => {
        // Arrange / Act
        const prefix = resolveAuthCookiePrefix({ deployEnv: 'preview' });

        // Assert
        expect(prefix).toBe('hospeda-staging');
    });

    it('keeps the Better Auth default in production so no prod user is signed out', () => {
        // Arrange / Act
        const prefix = resolveAuthCookiePrefix({ deployEnv: 'prod' });

        // Assert
        expect(prefix).toBe('better-auth');
    });

    it('keeps the default for local runs and when the variable is unset', () => {
        // Arrange / Act / Assert
        expect(resolveAuthCookiePrefix({ deployEnv: 'dev' })).toBe(DEFAULT_AUTH_COOKIE_PREFIX);
        expect(resolveAuthCookiePrefix({ deployEnv: 'test' })).toBe(DEFAULT_AUTH_COOKIE_PREFIX);
        expect(resolveAuthCookiePrefix({ deployEnv: undefined })).toBe(DEFAULT_AUTH_COOKIE_PREFIX);
        expect(resolveAuthCookiePrefix({ deployEnv: '' })).toBe(DEFAULT_AUTH_COOKIE_PREFIX);
    });

    it('never lets an unknown value select the staging prefix', () => {
        // Arrange / Act / Assert
        expect(resolveAuthCookiePrefix({ deployEnv: 'staging' })).toBe(DEFAULT_AUTH_COOKIE_PREFIX);
        expect(resolveAuthCookiePrefix({ deployEnv: 'PREVIEW' })).toBe(DEFAULT_AUTH_COOKIE_PREFIX);
    });

    it('tolerates surrounding whitespace on the staging value', () => {
        // Arrange / Act / Assert
        expect(resolveAuthCookiePrefix({ deployEnv: ' preview ' })).toBe(
            STAGING_AUTH_COOKIE_PREFIX
        );
    });

    it('never resolves staging and production to the same prefix', () => {
        // Arrange / Act
        const staging = resolveAuthCookiePrefix({ deployEnv: 'preview' });
        const production = resolveAuthCookiePrefix({ deployEnv: 'prod' });

        // Assert
        expect(staging).not.toBe(production);
    });
});

describe('getAuthSessionCookieNames', () => {
    it('returns the plain and __Secure- names for production', () => {
        // Arrange / Act
        const names = getAuthSessionCookieNames({ deployEnv: 'prod' });

        // Assert
        expect(names).toEqual(['better-auth.session_token', '__Secure-better-auth.session_token']);
    });

    it('returns the staging names for preview, disjoint from production', () => {
        // Arrange / Act
        const staging = getAuthSessionCookieNames({ deployEnv: 'preview' });
        const production = getAuthSessionCookieNames({ deployEnv: 'prod' });

        // Assert
        expect(staging).toEqual([
            'hospeda-staging.session_token',
            '__Secure-hospeda-staging.session_token'
        ]);
        expect(staging.filter((name) => production.includes(name))).toEqual([]);
    });
});

describe('admin surface (HOS-2766)', () => {
    it.each([
        ['preview', 'hospeda-staging-admin'],
        ['prod', 'hospeda-admin'],
        ['dev', 'hospeda-admin'],
        ['test', 'hospeda-admin'],
        [undefined, 'hospeda-admin']
    ] as const)('resolves the admin prefix for deployEnv=%s', (deployEnv, expected) => {
        // Arrange / Act
        const prefix = resolveAuthCookiePrefix({ deployEnv, surface: 'admin' });

        // Assert
        expect(prefix).toBe(expected);
    });

    it('exposes the admin prefix constants', () => {
        // Arrange / Act / Assert
        expect(ADMIN_AUTH_COOKIE_PREFIX).toBe('hospeda-admin');
        expect(STAGING_ADMIN_AUTH_COOKIE_PREFIX).toBe('hospeda-staging-admin');
    });

    it('treats an explicit web surface exactly like no surface', () => {
        // Arrange / Act / Assert
        for (const deployEnv of ['preview', 'prod', 'dev', 'test', undefined]) {
            expect(resolveAuthCookiePrefix({ deployEnv, surface: 'web' })).toBe(
                resolveAuthCookiePrefix({ deployEnv })
            );
            expect(getAuthSessionCookieNames({ deployEnv, surface: 'web' })).toEqual(
                getAuthSessionCookieNames({ deployEnv })
            );
        }
    });

    it('returns the admin cookie names, disjoint from the web ones, for every deployEnv', () => {
        // Arrange / Act / Assert
        for (const deployEnv of ['preview', 'prod', 'dev', 'test', undefined]) {
            const admin = getAuthSessionCookieNames({ deployEnv, surface: 'admin' });
            const web = getAuthSessionCookieNames({ deployEnv, surface: 'web' });
            expect(admin.filter((name) => web.includes(name))).toEqual([]);
        }
        expect(getAuthSessionCookieNames({ deployEnv: 'preview', surface: 'admin' })).toEqual([
            'hospeda-staging-admin.session_token',
            '__Secure-hospeda-staging-admin.session_token'
        ]);
        expect(getAuthSessionCookieNames({ deployEnv: 'prod', surface: 'admin' })).toEqual([
            'hospeda-admin.session_token',
            '__Secure-hospeda-admin.session_token'
        ]);
    });
});
