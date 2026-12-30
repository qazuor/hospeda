/**
 * @file unit-editor-sections.test.ts
 * @description The editor of a complex or hotel versus a common listing (HOS-55, U7.4):
 * sections by family, the owner's word in the label, statuses and completeness.
 *
 * The `SINGLE` blocks are the regression: their literals are what a common listing
 * showed before the families reached the editor.
 */

import { describe, expect, it } from 'vitest';
import { ACCOMMODATION_EDITOR_REGISTRY } from '@/lib/editor/accommodation-editor-sections';
import { resolveAccommodationCompleteness } from '@/lib/editor/editor-completeness';
import { resolveEditorSectionStatuses } from '@/lib/editor/editor-hub-status-model';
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

describe('common listing (SINGLE) regression', () => {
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
