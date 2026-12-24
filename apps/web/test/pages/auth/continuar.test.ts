/**
 * @file continuar.test.ts
 * @description Source contract of `/auth/continuar/` (HOS-3226, 6.4). Its logic
 * is tested in `auth-continue.test.ts` and `sign-in-preferences.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    join(__dirname, '../../../src/pages/[lang]/auth/continuar.astro'),
    'utf8'
);
const layout = readFileSync(join(__dirname, '../../../src/layouts/AuthLayout.astro'), 'utf8');

describe('/auth/continuar/', () => {
    it('is never stored and never indexed', () => {
        expect(source).toContain("headers.set('Cache-Control', 'private, no-store')");
        expect(source).toContain('<AuthLayout');
        expect(layout).toContain('noindex={true}');
    });

    it('validates the destination itself and never renders the raw parameter', () => {
        const [, afterValidation = ''] = source.split('const destinationHref =');
        expect(source).toContain('resolveSignInDestination({');
        expect(afterValidation).not.toContain('searchParams');
        expect(afterValidation).toContain('data-destination={destinationHref}');
    });

    it('sends a visitor without a session to sign in, keeping the destination', () => {
        const guest = source.slice(source.indexOf('if (!user)'), source.indexOf('Cache-Control'));
        expect(guest).toContain("path: 'auth/signin'");
        expect(guest).toContain('returnUrl: destination.path');
        expect(guest).toContain('callbackUrl: destination.url');
    });

    it("sends an operator inside a customer's account straight on (HOS-354)", () => {
        const operator = source.indexOf('if (user.actingAs) {');
        expect(operator).toBeGreaterThan(source.indexOf('const destinationHref ='));
        expect(operator).toBeLessThan(source.indexOf('data-auth-continue'));
        expect(source.slice(operator)).toMatch(
            /^if \(user\.actingAs\) \{\s*return Astro\.redirect\(destinationHref\);\s*\}/
        );
    });

    it('offers a plain link when the script cannot run', () => {
        expect(source).toMatch(/<a href=\{destinationHref\}/);
    });
});
