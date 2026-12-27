/**
 * @file account-security-index.test.ts
 * @description Source-based tests for the security area landing page
 * (SPEC-156 PR-2 T-016, updated by HOS-4178). The page links to the
 * existing password-change route and no longer shows the deferred-feature
 * stubs: the four «próximamente» features (2FA, sessions, login history,
 * change email) land with F5.84 and F5.102.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const landingSrc = readFileSync(
    resolve(__dirname, '../../src/routes/_authed/account/security/index.tsx'),
    'utf8'
);

describe('account/security/index.tsx (T-016, HOS-4178)', () => {
    it('registers the new route path', () => {
        expect(landingSrc).toContain("createFileRoute('/_authed/account/security/')");
    });

    it('links to the password change page at its new location', () => {
        expect(landingSrc).toContain('to="/account/security/change-password"');
    });

    it('renders the available actions section', () => {
        expect(landingSrc).toContain("t('admin-pages.security.available.title')");
        expect(landingSrc).toContain("t('admin-pages.security.changePassword.title')");
    });

    it('no longer shows the coming-soon stubs', () => {
        for (const id of ['twoFactorAuth', 'activeSessions', 'loginHistory', 'changeEmail']) {
            expect(landingSrc).not.toContain(`id: '${id}'`);
            expect(landingSrc).not.toContain(`admin-pages.security.stubs.${id}.title`);
        }
        expect(landingSrc).not.toContain('aria-disabled');
        expect(landingSrc).not.toContain('admin-common.comingSoon');
    });
});
