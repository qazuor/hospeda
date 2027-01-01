import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    new URL('../../src/pages/[lang]/acuerdo/index.astro', import.meta.url),
    'utf8'
);

describe('agreement public response navigation', () => {
    it('leads to sign-in and the protected subscription panel without forwarding the bearer token', () => {
        const link = source.match(
            /<a href=\{([^\n]+)\}>\{t\('billing\.agreements\.response\.signIn'\)\}/
        )?.[1];
        expect(link).toBeDefined();
        expect(link).toContain('/auth/signin/?redirect=');
        expect(link).toMatch(/encodeURIComponent\(`\/\$\{locale\}\/mi-cuenta\/suscripcion\/`\)/);
        expect(link).not.toMatch(/token|Astro\.url|location|search|hash/);
    });
    it('keeps the public shell session-blind and free from protected response operations', () => {
        expect(source).not.toMatch(
            /Astro\.locals\.(user|session)|Astro\.cookies|agreementsApi|endpoints-protected/
        );
        expect(source).toContain('analytics={false}');
        expect(source).toContain("'Referrer-Policy', 'no-referrer'");
    });
});
