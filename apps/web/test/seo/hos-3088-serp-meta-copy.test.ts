/**
 * HOS-3088: the search-result title and description of `/suscriptores/planes/` and
 * `/contacto/`, pinned against the locale files and the page source.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../..');
const BRAND_SUFFIX = ' | Hospeda';
const LOCALES = ['es', 'en', 'pt'] as const;
const length = (value: string): number => Array.from(value).length;

function locale(file: string, lang: string): Record<string, unknown> {
    return JSON.parse(
        readFileSync(resolve(ROOT, `packages/i18n/src/locales/${lang}/${file}.json`), 'utf8')
    ) as Record<string, unknown>;
}

function pricingIndex(lang: string): Record<string, string> {
    return (locale('pricing', lang) as { index: Record<string, string> }).index;
}

describe('plan index search-result copy', () => {
    it('pins the approved Spanish title and descriptions', () => {
        const index = pricingIndex('es');

        expect(index.title).toBe('Planes y precios para turistas y anfitriones');
        expect(index.descriptionWithTrial_other).toBe(
            'Planes para viajar, alquilar tu alojamiento, publicar tu local en Comer y salir o tus experiencias. Para publicar, empezás con {{count}} días de prueba gratis.'
        );
        expect(index.description).toBe(
            'Planes para viajar, alquilar tu alojamiento, publicar tu local en Comer y salir o tus experiencias. Mirá qué incluye cada plan y desde cuánto sale.'
        );
    });

    it.each(LOCALES)('%s fits 60 characters with the brand suffix', (lang) => {
        expect(length(`${pricingIndex(lang).title}${BRAND_SUFFIX}`)).toBeLessThanOrEqual(60);
    });

    it.each(LOCALES)('%s keeps every description within 140-160 for 1 to 365 days', (lang) => {
        const index = pricingIndex(lang);
        const rendered = [
            index.description ?? '',
            ...[1, 30, 365].flatMap((days) => [
                (index.descriptionWithTrial_one ?? '').replace('{{count}}', String(days)),
                (index.descriptionWithTrial_other ?? '').replace('{{count}}', String(days))
            ])
        ];
        for (const text of rendered) {
            expect(length(text), text).toBeGreaterThanOrEqual(140);
            expect(length(text), text).toBeLessThanOrEqual(160);
        }
    });

    it.each(LOCALES)('%s interpolates the trial length instead of stating it', (lang) => {
        const index = pricingIndex(lang);
        for (const key of ['descriptionWithTrial_one', 'descriptionWithTrial_other']) {
            expect(index[key], `${lang}.${key}`).toContain('{{count}}');
            expect(index[key], `${lang}.${key}`).not.toMatch(/\d/);
        }
        expect(index.description).not.toMatch(/\d/);
    });

    it('reads the trial from the catalogue and falls back to the trial-free copy', () => {
        const page = readFileSync(
            resolve(ROOT, 'apps/web/src/pages/[lang]/suscriptores/planes/index.astro'),
            'utf8'
        );

        expect(page).toContain(
            'const publishingTrial = resolvePublishingTrialDays({ trialDays });'
        );
        expect(page).toContain("? t('pricing.index.description')");
        expect(page).toContain(
            ": tPlural('pricing.index.descriptionWithTrial', publishingTrial.days);"
        );
        expect(page).toContain('description={metaDescription}');
    });
});

describe('contact search-result copy', () => {
    const description = String(locale('contact', 'es').description);

    it('pins the Spanish description within 140-160 characters', () => {
        expect(description).toBe(
            'Escribinos por WhatsApp, email, teléfono o formulario con tus consultas sobre alojamientos, publicaciones y pagos. Respondemos en menos de 24 horas hábiles.'
        );
        expect(length(description)).toBeGreaterThanOrEqual(140);
        expect(length(description)).toBeLessThanOrEqual(160);
    });

    it('promises the 24 business hours reply in every locale', () => {
        const promises = {
            es: /24 horas hábiles/,
            en: /24 business hours/,
            pt: /24 horas úteis/
        } as const;
        for (const lang of LOCALES) {
            const contact = locale('contact', lang) as { description: string };
            expect(contact.description).toMatch(promises[lang]);
            expect(length(contact.description)).toBeLessThanOrEqual(160);
            expect(JSON.stringify(contact)).not.toMatch(
                /\b24 ?(?:hs|h|hours|horas)\b(?! (?:hábiles|úteis|business))/
            );
        }
    });

    it('calls no locality «pueblo»', () => {
        for (const text of [
            description,
            ...LOCALES.map((lang) => pricingIndex(lang).description ?? '')
        ]) {
            expect(text).not.toMatch(/\b(?:pueblos?|pueblit[oa]s?)\b/i);
        }
    });
});
