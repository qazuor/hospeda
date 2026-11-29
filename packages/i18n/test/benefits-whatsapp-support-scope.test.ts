/**
 * @file benefits-whatsapp-support-scope.test.ts
 * @description WhatsApp support is not a promise to every account: wherever the benefits copy
 * mentions it, the sentence must scope it to the plans that include it. Support is gated by the
 * `priority_support` / `vip_support` entitlements, not granted to everyone.
 */

import fs from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = ['es', 'en', 'pt'] as const;

/** Per-locale marker proving the plan scope is stated. */
const PLAN_SCOPE: Record<(typeof LOCALES)[number], RegExp> = {
    es: /en los planes que lo incluyen/,
    en: /on the plans that include it/,
    pt: /nos planos que o incluem/
};

// Default import on purpose: `test/setup.ts` mocks the named `readFileSync` export.
const read = (locale: string): Record<string, unknown> =>
    JSON.parse(
        fs.readFileSync(resolve(__dirname, `../src/locales/${locale}/benefits.json`), 'utf8')
    );

describe.each(LOCALES)('benefits WhatsApp support scope (%s)', (locale) => {
    const benefits = read(locale) as {
        description: string;
        benefits: { support247: { description: string } };
    };

    it('benefits.description mentions WhatsApp only with the plan scope', () => {
        expect(benefits.description).toMatch(/WhatsApp/);
        expect(benefits.description).toMatch(PLAN_SCOPE[locale]);
    });

    it('the support benefit card scopes WhatsApp to the plans that include it', () => {
        expect(benefits.benefits.support247.description).toMatch(/WhatsApp/);
        expect(benefits.benefits.support247.description).toMatch(PLAN_SCOPE[locale]);
    });
});
