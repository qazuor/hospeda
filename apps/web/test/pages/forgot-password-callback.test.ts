/**
 * @file forgot-password-callback.test.ts
 * @description Source-reading test: the forgot-password page forwards a
 * validated `callbackUrl` onto the reset URL it hands the island (HOS-2766
 * T-071, AC-14). Astro can't be rendered in Vitest; the runtime behaviour is
 * covered by `test/lib/auth-reset-callback.test.ts`.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/auth/forgot-password.astro'),
    'utf8'
);

describe('forgot-password.astro callbackUrl (HOS-2766)', () => {
    it('reads callbackUrl from the query and validates it through the helper', () => {
        expect(src).toContain("import { appendResetCallbackUrl } from '@/lib/auth-reset-callback'");
        expect(src).toMatch(/rawCallbackUrl: Astro\.url\.searchParams\.get\('callbackUrl'\)/);
        expect(src).toMatch(/siteUrl: getSiteUrl\(\)/);
        expect(src).toMatch(/adminUrl: getAdminUrl\(\)/);
        // Exact admin/site origins only: no environment switch reaches the helper.
        expect(src).not.toMatch(/isProduction/);
    });

    it('hands the island the resulting reset URL', () => {
        expect(src).toMatch(/<ForgotPassword[\s\S]*resetPasswordUrl=\{resetPasswordUrl\}/);
    });

    it('skips the already-authenticated redirect when reached with a callbackUrl (admin flow)', () => {
        const script = src.slice(src.indexOf('<script>'));
        const guard = script.indexOf(
            "new URLSearchParams(window.location.search).has('callbackUrl')"
        );
        const session = script.indexOf('/api/auth/get-session');
        expect(guard).toBeGreaterThan(-1);
        // The skip must come before the session probe and its redirect.
        expect(guard).toBeLessThan(session);
    });
});
