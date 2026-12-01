/**
 * HOS-2674 AC-8.1 / AC-8.2: the AI chat add-on bullet on the presentation pages
 * says the quota is per CALENDAR month. The pages are static and cacheable, so
 * the copy is a constant sentence and never a computed date.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PAGES = ['alojamientos', 'comer-y-salir', 'experiencias'] as const;

describe('presentation pages: AI chat add-on bullet', () => {
    it.each(PAGES)('should say "Por mes calendario" on the %s page', (page) => {
        // Arrange
        const source = readFileSync(
            resolve(__dirname, `../../src/pages/[lang]/presentacion/${page}/index.astro`),
            'utf8'
        );
        const bullet = source
            .split('\n')
            .find((line) => line.includes('Más consultas al chat de IA'));

        // Assert
        expect(bullet).toBeDefined();
        expect(bullet).toContain('<em>Por mes calendario.</em>');
        expect(bullet).not.toMatch(/<em>Por mes\.<\/em>/);
    });
});
