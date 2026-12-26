/**
 * `AuthLayout` loads the Umami tag so sign-in and sign-up are measured and the
 * auth error codes kept by the URL sanitizer reach a pageview. It sets no
 * `awaitIdentity` (no UserMenu on these pages), and the routes stay out of
 * session recording. Source-level (an `.astro` cannot be rendered in vitest here).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRecordingExcludedPath } from '../../src/lib/analytics/recording-exclusions';

const layout = readFileSync(resolve(__dirname, '../../src/layouts/AuthLayout.astro'), 'utf8');

describe('AuthLayout analytics', () => {
    it('renders the Umami tag inside the head', () => {
        const head = layout.slice(layout.indexOf('<head>'), layout.indexOf('</head>'));
        expect(layout).toContain(
            "import UmamiScript from '@/components/analytics/UmamiScript.astro';"
        );
        expect(head).toMatch(/<UmamiScript\s*\/>/);
    });

    it('does not hold the first pageview for an identity nobody settles', () => {
        expect(layout).not.toMatch(/<UmamiScript[^>]*awaitIdentity/);
    });

    it('makes leaving the auth section a full page load', () => {
        expect(layout).toContain(
            "import { installAuthExitNavigation } from '@/lib/analytics/auth-exit-navigation';"
        );
        expect(layout).toMatch(/^\s*installAuthExitNavigation\(\);/m);
    });

    it('keeps every auth page out of session recording', () => {
        for (const page of ['signin', 'signup', 'reset-password', 'verify-email']) {
            expect(isRecordingExcludedPath({ pathname: `/es/auth/${page}/` })).toBe(true);
        }
    });
});
