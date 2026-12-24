/**
 * @file auth-surface.test.ts
 * @description HOS-2766 T-029 (AC-1, AC-3): which surface's session the API
 * reads for a request. The full precedence table of spec §6.6.
 */

import { describe, expect, it } from 'vitest';
import { resolveAuthSurface } from '../../src/lib/auth-surface';

describe('resolveAuthSurface', () => {
    it.each([
        // Rule 1: the admin route prefix wins, whatever the header says.
        ['/api/v1/admin/users', undefined, 'admin'],
        ['/api/v1/admin/users', 'web', 'admin'],
        ['/api/v1/admin/users', 'something-else', 'admin'],
        ['/api/v1/admin/', undefined, 'admin'],
        // Better Auth is decided by its mount path, never by the header (HOS-354).
        ['/api/auth/change-email', 'admin', 'web'],
        ['/api/auth/get-session', undefined, 'web'],
        ['/api/admin-auth/sign-in/email', undefined, 'admin'],
        ['/api/admin-auth/get-session', 'web', 'admin'],
        // Rule 2: the header, trimmed and lowercased, equal to admin.
        ['/api/v1/public/auth/me', 'admin', 'admin'],
        ['/api/v1/public/auth/me', '  Admin ', 'admin'],
        ['/api/v1/protected/users/me', 'ADMIN', 'admin'],
        // Rule 3: everything else is web.
        ['/api/v1/public/auth/me', undefined, 'web'],
        ['/api/v1/public/auth/me', '', 'web'],
        ['/api/v1/public/auth/me', 'web', 'web'],
        ['/api/v1/public/auth/me', 'administrator', 'web'],
        ['/api/v1/public/auth/me', 'adm in', 'web'],
        ['/api/v1/protected/users/me', null, 'web']
    ] as const)('path %s with header %j resolves to %s', (path, surfaceHeader, expected) => {
        // Act
        const surface = resolveAuthSurface({ path, surfaceHeader });

        // Assert
        expect(surface).toBe(expected);
    });

    it('does not treat a lookalike prefix as the admin route tree', () => {
        // Act / Assert
        expect(
            resolveAuthSurface({ path: '/api/v1/administration', surfaceHeader: undefined })
        ).toBe('web');
        expect(resolveAuthSurface({ path: '/api/v1/admin', surfaceHeader: undefined })).toBe('web');
        expect(
            resolveAuthSurface({ path: '/x/api/v1/admin/users', surfaceHeader: undefined })
        ).toBe('web');
    });
});
