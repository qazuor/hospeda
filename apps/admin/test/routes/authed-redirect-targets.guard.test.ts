/**
 * Guard: the `/_authed` layout translates the guard decisions into IN-ADMIN
 * redirects only (HOS-2766 T-061, AC-19).
 *
 * `decideAuthedGuard` is unit-tested on its own; this pins the other half, the
 * `switch` in `routes/_authed.tsx`, which is a route file and is not unit
 * tested. A user without `ACCESS_PANEL_ADMIN` must land on the admin's own
 * `/auth/forbidden` (which shows the ADMIN session's email and signs out only
 * that session), never on the web's `/{lang}/acceso-denegado/`.
 *
 * Blind spot: a source-level check; it proves the literal redirect calls exist
 * in the right `case`, not that TanStack Router honours them (the AC-19 e2e
 * covers that).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, '../../src/routes/_authed.tsx'), 'utf8');

/** Text of one `case '<kind>':` up to the next `case` or the switch end. */
const caseBody = (kind: string): string => {
    const match = new RegExp(`case '${kind}':([\\s\\S]*?)(?=\\n\\s*case '|\\n\\s*}\\n)`).exec(
        source
    );
    return match?.[1] ?? '';
};

describe('_authed redirect targets (HOS-2766)', () => {
    it('sends a user without panel access to the admin forbidden page', () => {
        expect(caseBody('redirect-forbidden')).toMatch(
            /throw redirect\(\{\s*to:\s*'\/auth\/forbidden'\s*\}\)/
        );
    });

    it('sends a guest to the admin signin with the guard-built search', () => {
        expect(caseBody('redirect-signin')).toMatch(
            /throw redirect\(\{\s*to:\s*decision\.to,\s*search:\s*decision\.search\s*\}\)/
        );
    });

    it('never redirects to the web app (no href redirects, no web forbidden page)', () => {
        expect(source).not.toMatch(/redirect\(\{\s*href:/);
        expect(source).not.toContain('acceso-denegado');
        expect(source).not.toContain('redirect-web-forbidden');
    });

    it('no longer resolves a locale for web redirects it does not build', () => {
        expect(source).not.toContain('fetchPreferredLocale');
        expect(source).not.toContain('resolveDisplayLocale');
    });
});
