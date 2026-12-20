import { describe, expect, it } from 'vitest';
import ceibas from '../../../../packages/seed/src/data/destination/022-destination-ceibas.json';
import departamentoColon from '../../../../packages/seed/src/data/destination/104-destination-departamento-colon.json';
import payload from '../../../../packages/seed/src/data-migrations/data/0239-hos-3097-translations.json';
import { buildDestinationDetailMetadata } from '../../src/lib/seo/detail-metadata';
import { isTranslated } from '../../src/lib/seo/translation-indexability';

describe('HOS-3097 translations satisfy the HOS-3081 indexability predicate', () => {
    it('marks every destination as translated in pt and en', () => {
        for (const item of payload.destinations) {
            const entity = {
                summary: item.summary.es,
                description: item.description.es,
                summaryI18n: item.summary,
                descriptionI18n: item.description
            };
            expect(isTranslated({ entity, locale: 'pt', kind: 'destination' }), item.slug).toBe(
                true
            );
            expect(isTranslated({ entity, locale: 'en', kind: 'destination' }), item.slug).toBe(
                true
            );
        }
    });

    it('marks every cited post as translated in pt and en', () => {
        for (const item of payload.posts) {
            const entity = {
                title: item.title.es,
                summary: item.summary.es,
                content: item.content.es,
                titleI18n: item.title,
                summaryI18n: item.summary,
                contentI18n: item.content
            };
            expect(isTranslated({ entity, locale: 'pt', kind: 'post' }), item.slug).toBe(true);
            expect(isTranslated({ entity, locale: 'en', kind: 'post' }), item.slug).toBe(true);
        }
    });

    it('marks every selected event as translated in pt and en', () => {
        for (const item of payload.events) {
            const entity = {
                name: item.name.es,
                summary: item.summary.es,
                description: item.description.es,
                nameI18n: item.name,
                summaryI18n: item.summary,
                descriptionI18n: item.description
            };
            expect(isTranslated({ entity, locale: 'pt', kind: 'event' }), item.slug).toBe(true);
            expect(isTranslated({ entity, locale: 'en', kind: 'event' }), item.slug).toBe(true);
        }
    });

    it('passes with the actual Ceibas baseline fixture, not only the migration payload', () => {
        expect(isTranslated({ entity: ceibas, locale: 'pt', kind: 'destination' })).toBe(true);
        expect(isTranslated({ entity: ceibas, locale: 'en', kind: 'destination' })).toBe(true);
    });

    it.each([
        ['pt', 'Conheça Departamento Colón, Entre Ríos.'],
        ['en', 'Explore Departamento Colón, Entre Ríos.']
    ] as const)('pins the department curated-SEO storage blocker in %s', (locale, template) => {
        const item = payload.destinations.find(({ slug }) => slug === 'departamento-colon');
        if (!item) throw new Error('Missing department translation');
        const curatedButUnread =
            'Curated localized SEO description which the current reader cannot consume.';
        const metadata = buildDestinationDetailMetadata({
            locale,
            name: departamentoColon.name,
            province: 'Entre Ríos',
            summary: item.summary[locale],
            seo: { title: departamentoColon.seo.title, description: curatedButUnread }
        });

        expect(item.summary[locale].length).toBeGreaterThan(155);
        expect(metadata.description).toBe(template);
        expect(metadata.description).not.toBe(curatedButUnread);
    });

    it('is not vacuous: removing one required locale makes the same payload untranslated', () => {
        const item = payload.posts[0];
        if (!item) throw new Error('Missing post fixture');
        const entity = {
            title: item.title.es,
            summary: item.summary.es,
            content: item.content.es,
            titleI18n: item.title,
            summaryI18n: item.summary,
            contentI18n: { ...item.content, en: '' }
        };
        expect(isTranslated({ entity, locale: 'en', kind: 'post' })).toBe(false);
    });
});
