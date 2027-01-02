/**
 * @file unit-editor-sections.test.ts
 * @description The editor of a complex or hotel versus a common listing (HOS-55, U7.4):
 * sections by family, the owner's word in the label, statuses and completeness.
 *
 * The `SINGLE` blocks are the regression: their literals are what a common listing
 * showed before the families reached the editor.
 */

import { unitNounWord } from '@repo/i18n';
import { UNIT_NOUNS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { transformAccommodationEdit } from '@/lib/api/transforms';
import {
    ACCOMMODATION_EDITOR_REGISTRY,
    buildAccommodationEditorRegistry,
    findEditorSectionBySlug
} from '@/lib/editor/accommodation-editor-sections';
import { resolveAccommodationCompleteness } from '@/lib/editor/editor-completeness';
import { resolveEditorSectionStatuses } from '@/lib/editor/editor-hub-status-model';
import { readFamilyReadiness, shouldPromptPublishReady } from '@/lib/editor/publish-ready-prompt';
import { createTranslations } from '@/lib/i18n';

const { t } = createTranslations('es');

/** `[id, slug, group, saveModel, label]` of every section a common listing has. */
const SINGLE_SECTIONS = [
    ['basicInfo', 'datos', 'property', 'bar', 'Información básica'],
    ['capacityPricing', 'capacidad-precio', 'property', 'bar', 'Capacidad y precio'],
    ['location', 'ubicacion', 'property', 'bar', 'Ubicación'],
    ['amenities', 'servicios', 'property', 'bar', 'Servicios y comodidades'],
    ['policies', 'politicas', 'property', 'bar', t('host.properties.editor.section.policies')],
    ['photos', 'fotos', 'content', 'auto', 'Fotos'],
    ['faqs', 'preguntas', 'content', 'auto', 'Preguntas frecuentes'],
    [
        'aiQuestions',
        'preguntas-ia',
        'content',
        'auto',
        t('host.properties.editor.section.aiQuestions')
    ],
    ['contact', 'contacto', 'content', 'bar', 'Contacto y redes'],
    ['seo', 'seo', 'content', 'bar', t('host.properties.editor.section.seo')],
    ['calendar', 'calendario', 'management', 'auto', 'Calendario'],
    [
        'translations',
        'traducciones',
        'management',
        'auto',
        t('host.properties.editor.translation.sectionTitle')
    ],
    ['externalReputation', 'reputacion', 'management', 'auto', 'Reputación externa']
];

const EMPTY_READINESS = {
    description: '',
    capacity: null,
    minNights: null,
    bedrooms: null,
    bathrooms: null,
    hasMainImage: false
};

const STATUS_INPUT = {
    hasDescription: true,
    maxGuests: 4,
    basePrice: 100,
    hasCoordinates: true,
    amenityCount: 1,
    featureCount: 0,
    photoCount: 2,
    faqCount: 0,
    hasContact: true,
    publishReadiness: {
        description: 'Una casa.',
        capacity: 4,
        minNights: 1,
        bedrooms: 2,
        bathrooms: 1,
        hasMainImage: true
    }
};

function summarise(registry: typeof ACCOMMODATION_EDITOR_REGISTRY) {
    return registry.sections.map((section) => [
        section.id,
        section.slug,
        section.group,
        section.saveModel,
        t(section.labelKey)
    ]);
}

/** A complex with everything but a ready unit. */
const COMPLEX_READINESS = {
    description: 'Cuatro cabañas.',
    capacity: null,
    minNights: 2,
    bedrooms: null,
    bathrooms: null,
    hasMainImage: true,
    family: 'COMPLEX' as const,
    hasReadyUnit: false
};

function registryOf(subject: Parameters<typeof buildAccommodationEditorRegistry>[0]) {
    return buildAccommodationEditorRegistry(subject);
}

describe('common listing (SINGLE) regression', () => {
    it('builds the same registry for a listing that says it is common', () => {
        const registry = registryOf({ sectionStates: {}, family: 'SINGLE', unitNoun: null });

        expect(summarise(registry)).toEqual(SINGLE_SECTIONS);
        expect(registry).not.toHaveProperty('hiddenSectionLabelKeys');
    });

    it('has no units or common areas page', () => {
        expect(findEditorSectionBySlug({ slug: 'unidades', family: 'SINGLE' })).toBeUndefined();
        expect(findEditorSectionBySlug({ slug: 'unidades', family: 'COMPLEX' })?.id).toBe('units');
        expect(
            findEditorSectionBySlug({ slug: 'areas-comunes', family: 'SINGLE' })
        ).toBeUndefined();
    });

    it('adds no unit facts to the editor data or the readiness input', () => {
        const data = transformAccommodationEdit({
            item: { id: 'a', family: 'SINGLE', unitNoun: null, unitGroups: [] }
        });

        expect(data).not.toHaveProperty('family');
        expect(data).not.toHaveProperty('unitNoun');
        expect(data).not.toHaveProperty('hasReadyUnit');
        expect(readFamilyReadiness({ accommodation: data })).toEqual({});
    });

    it('keeps the same sections, in order, with the same labels', () => {
        expect(summarise(ACCOMMODATION_EDITOR_REGISTRY)).toEqual(SINGLE_SECTIONS);
    });

    it('keeps the same completeness', () => {
        expect(resolveAccommodationCompleteness({ input: EMPTY_READINESS })).toEqual({
            done: 0,
            total: 3,
            missing: ['basicInfo', 'capacityPricing', 'photos'],
            requiredSections: ['basicInfo', 'capacityPricing', 'photos']
        });
    });

    it('keeps the guests line on capacity and price', () => {
        expect(resolveEditorSectionStatuses({ input: STATUS_INPUT }).capacityPricing).toEqual({
            labelKey: 'host.properties.editor.hub.status.guests',
            tone: 'neutral',
            params: { count: 4 }
        });
    });

    it('keeps the missing price line', () => {
        const statuses = resolveEditorSectionStatuses({
            input: { ...STATUS_INPUT, basePrice: null }
        });
        expect(statuses.capacityPricing).toEqual({
            labelKey: 'host.properties.editor.hub.status.missingPrice',
            tone: 'warning'
        });
    });

    it('keeps the blocking fields of an empty listing', () => {
        const statuses = resolveEditorSectionStatuses({
            input: { ...STATUS_INPUT, publishReadiness: EMPTY_READINESS }
        });
        expect(statuses.capacityPricing?.missingRequirementLabelKeys).toEqual(
            ['capacity', 'minNights', 'bedrooms', 'bathrooms'].map(
                (id) => `host.properties.editor.publishRequirement.${id}`
            )
        );
        expect(statuses.units).toBeUndefined();
    });
});

describe('complex or hotel', () => {
    it.each([
        'COMPLEX',
        'HOTEL'
    ] as const)('calls capacity and price «Estadía» in a %s', (family) => {
        const registry = registryOf({ sectionStates: {}, family, unitNoun: 'CABIN' });
        const stay = registry.sections.find((section) => section.id === 'capacityPricing');

        expect(stay && t(stay.labelKey)).toBe('Estadía');
    });

    it('names the units page with the chosen word, and offers the common areas (U7.9)', () => {
        const registry = registryOf({
            sectionStates: {},
            family: 'COMPLEX',
            unitNoun: 'APARTMENT'
        });

        const units = registry.sections.find((section) => section.id === 'units');
        expect(units?.slug).toBe('unidades');
        expect(units && t(units.labelKey)).toBe('Departamentos');
        const areas = registry.sections.find((section) => section.id === 'commonAreas');
        expect(areas?.slug).toBe('areas-comunes');
        expect(areas && t(areas.labelKey)).toBe('Áreas comunes');
        expect(registry).not.toHaveProperty('hiddenSectionLabelKeys');
    });

    it('calls the units of a hotel rooms', () => {
        const registry = registryOf({ sectionStates: {}, family: 'HOTEL', unitNoun: null });

        const units = registry.sections.find((section) => section.id === 'units');
        expect(units && t(units.labelKey)).toBe('Habitaciones');
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('spells every section title like the word, %s', (locale) => {
        const translate = createTranslations(locale).t;

        for (const noun of UNIT_NOUNS) {
            const { plural } = unitNounWord({ noun, locale });
            expect(translate(`accommodation-units.editor.sectionTitle.${noun}`)).toBe(
                plural.charAt(0).toUpperCase() + plural.slice(1)
            );
        }
    });

    it('keeps the unit facts in the editor data', () => {
        const data = transformAccommodationEdit({
            item: { id: 'a', family: 'HOTEL', unitNoun: 'ROOM', hasReadyUnit: true }
        });

        expect(data).toMatchObject({ family: 'HOTEL', unitNoun: 'ROOM', hasReadyUnit: true });
        expect(readFamilyReadiness({ accommodation: data })).toEqual({
            family: 'HOTEL',
            hasReadyUnit: true
        });
    });

    it('asks for no capacity, bedrooms or bathrooms, and for a ready unit', () => {
        expect(resolveAccommodationCompleteness({ input: COMPLEX_READINESS })).toEqual({
            done: 3,
            total: 4,
            missing: ['units'],
            requiredSections: ['basicInfo', 'capacityPricing', 'photos', 'units']
        });
    });

    it('is complete with a ready unit', () => {
        const input = { ...COMPLEX_READINESS, hasReadyUnit: true };

        expect(resolveAccommodationCompleteness({ input }).missing).toEqual([]);
    });

    it('says nothing about price or guests on «Estadía»', () => {
        for (const basePrice of [null, 100]) {
            const statuses = resolveEditorSectionStatuses({
                input: { ...STATUS_INPUT, basePrice, publishReadiness: COMPLEX_READINESS }
            });

            expect(statuses.capacityPricing).toBeUndefined();
        }
    });

    it('blocks on the minimum stay alone, and on the units', () => {
        const statuses = resolveEditorSectionStatuses({
            input: {
                ...STATUS_INPUT,
                publishReadiness: { ...COMPLEX_READINESS, minNights: null }
            }
        });

        expect(statuses.capacityPricing?.missingRequirementLabelKeys).toEqual([
            'host.properties.editor.publishRequirement.minNights'
        ]);
        expect(statuses.units?.missingRequirementLabelKeys).toEqual([
            'host.properties.editor.publishRequirement.readyUnit'
        ]);
    });

    it('offers publishing when the minimum stay completes a complex with a ready unit', () => {
        const after = { ...COMPLEX_READINESS, hasReadyUnit: true };

        expect(
            shouldPromptPublishReady({
                before: { ...after, minNights: null },
                after,
                isDraft: true,
                canPublish: true
            })
        ).toBe(true);
    });
});
