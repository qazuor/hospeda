/**
 * @file beneficios-five-items.test.ts
 * @description HOS-2647: experience and venue each publish five benefits, on the benefits page and
 * on their own landing page, from the same `*.landing.benefits.itemN` keys. Source-read, because
 * Astro pages cannot be rendered in Vitest.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string): string => readFileSync(resolve(__dirname, '../../src', rel), 'utf8');

const LOCALES = ['es', 'en', 'pt'] as const;
const ITEMS = [1, 2, 3, 4, 5] as const;

const SURFACES = [
    {
        ns: 'experience',
        files: [
            'pages/[lang]/beneficios/index.astro',
            'pages/[lang]/planes/experiencias/index.astro'
        ]
    },
    {
        ns: 'venue',
        files: [
            'pages/[lang]/beneficios/index.astro',
            'pages/[lang]/planes/comer-y-salir/index.astro'
        ]
    }
] as const;

const readLocale = (locale: string, ns: string): Record<string, unknown> =>
    JSON.parse(
        readFileSync(
            resolve(__dirname, `../../../../packages/i18n/src/locales/${locale}/${ns}.json`),
            'utf8'
        )
    );

describe.each(SURFACES)('$ns benefits', ({ ns, files }) => {
    it.each(files)('%s reads items 1 to 5', (file) => {
        const src = read(file);
        for (const n of ITEMS) {
            expect(src).toContain(`${ns}.landing.benefits.item${n}.title`);
            expect(src).toContain(`${ns}.landing.benefits.item${n}.desc`);
        }
        expect(src).not.toContain(`${ns}.landing.benefits.item6`);
    });

    it.each(LOCALES)('%s defines five non-empty items and never mentions WhatsApp', (locale) => {
        const benefits = (readLocale(locale, ns).landing as { benefits: Record<string, unknown> })
            .benefits;
        for (const n of ITEMS) {
            const item = benefits[`item${n}`] as { title: string; desc: string };
            expect(item.title.trim().length).toBeGreaterThan(0);
            expect(item.desc.trim().length).toBeGreaterThan(0);
            expect(`${item.title} ${item.desc}`).not.toMatch(/whatsapp/i);
        }
    });
});

describe('plan-gated benefits say so', () => {
    it('es items 4 and 5 hedge with «según tu plan» or «Si tu plan» / «los planes que lo incluyen»', () => {
        for (const ns of ['experience', 'venue']) {
            const benefits = (
                readLocale('es', ns).landing as { benefits: Record<string, { desc: string }> }
            ).benefits;
            for (const n of [4, 5]) {
                expect(benefits[`item${n}`]?.desc).toMatch(
                    /según tu plan|tu plan lo incluye|planes que lo incluyen/
                );
            }
        }
    });
});
