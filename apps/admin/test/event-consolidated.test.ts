/**
 * @file event-consolidated.test.ts
 * @description Tests for the Event consolidated config, specifically asserting
 * the FR-1 / FR-5 contract:
 *   - `event.description` is `FieldTypeEnum.RICH_TEXT` (not TEXTAREA).
 *   - `typeConfig.allowedFeatures` includes the full toolbar set INCLUDING `LINK`.
 *   - `required === true` and `maxLength === 5000` are preserved.
 *   - The textarea-only `minRows` key is dropped.
 *
 * Mirrors the structure of `apps/admin/test/accommodation-consolidated.test.ts`.
 */

import { EventCategoryEnum, EventPatchInputSchema, PermissionEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    FieldTypeEnum,
    RichTextFeatureEnum
} from '../src/components/entity-form/enums/form-config.enums';
import { createEventConsolidatedConfig } from '../src/features/events/config/event-consolidated.config';

// Mock translation function — returns the i18n key verbatim
const mockT = vi.fn((key: string) => key) as ReturnType<
    typeof import('@repo/i18n').useTranslations
>['t'];

describe('EventConsolidatedConfig', () => {
    it('keeps the category codes as values and displays Spanish labels', () => {
        const category = createEventConsolidatedConfig(mockT)
            .sections.find((section) => section.id === 'basic-info')
            ?.fields.find((field) => field.id === 'category');
        const config = category?.typeConfig as
            | { readonly options: readonly { readonly value: string; readonly label: string }[] }
            | undefined;

        expect(config?.options).toHaveLength(9);
        expect(config?.options.map(({ value }) => value)).toEqual(Object.values(EventCategoryEnum));
        expect(config?.options.map(({ label }) => label)).toEqual([
            'Música',
            'Cultura',
            'Deportes',
            'Gastronomía',
            'Festival',
            'Naturaleza',
            'Teatro',
            'Taller',
            'Otro'
        ]);
    });

    describe('createEventConsolidatedConfig — FR-1 / FR-5', () => {
        it('exposes the basic-info section', () => {
            const config = createEventConsolidatedConfig(mockT);
            const basicInfo = config.sections.find((s) => s.id === 'basic-info');
            expect(basicInfo).toBeDefined();
        });

        it('declares event.description as RICH_TEXT (FR-1)', () => {
            const config = createEventConsolidatedConfig(mockT);
            const basicInfo = config.sections.find((s) => s.id === 'basic-info');
            const description = basicInfo?.fields.find((f) => f.id === 'description');

            expect(description).toBeDefined();
            expect(description?.type).toBe(FieldTypeEnum.RICH_TEXT);
        });

        it('preserves description maxLength=5000 and required=true (FR-1)', () => {
            const config = createEventConsolidatedConfig(mockT);
            const basicInfo = config.sections.find((s) => s.id === 'basic-info');
            const description = basicInfo?.fields.find((f) => f.id === 'description');

            // The RichTextFieldConfig carries maxLength under typeConfig
            const typeConfig = description?.typeConfig as
                | { maxLength?: number; minRows?: number; minLength?: number }
                | undefined;
            expect(typeConfig?.maxLength).toBe(5000);
            expect(description?.required).toBe(true);
        });

        it('drops the textarea-only minRows key on the RICH_TEXT description (FR-1)', () => {
            const config = createEventConsolidatedConfig(mockT);
            const basicInfo = config.sections.find((s) => s.id === 'basic-info');
            const description = basicInfo?.fields.find((f) => f.id === 'description');

            const typeConfig = description?.typeConfig as { minRows?: number } | undefined;
            expect(typeConfig?.minRows).toBeUndefined();
        });

        it('declares allowedFeatures with the full toolbar set INCLUDING LINK (FR-1 / FR-5)', () => {
            const config = createEventConsolidatedConfig(mockT);
            const basicInfo = config.sections.find((s) => s.id === 'basic-info');
            const description = basicInfo?.fields.find((f) => f.id === 'description');

            const typeConfig = description?.typeConfig as
                | { allowedFeatures?: RichTextFeatureEnum[] }
                | undefined;
            const features = typeConfig?.allowedFeatures;

            expect(features).toBeDefined();
            expect(features).toContain(RichTextFeatureEnum.BOLD);
            expect(features).toContain(RichTextFeatureEnum.ITALIC);
            expect(features).toContain(RichTextFeatureEnum.UNDERLINE);
            expect(features).toContain(RichTextFeatureEnum.LIST);
            expect(features).toContain(RichTextFeatureEnum.ORDERED_LIST);
            expect(features).toContain(RichTextFeatureEnum.HEADING);
            expect(features).toContain(RichTextFeatureEnum.QUOTE);
            expect(features).toContain(RichTextFeatureEnum.LINK);
        });
    });

    it('never asks for a destination: the location decides it (HOS-3879)', () => {
        const fields = createEventConsolidatedConfig(mockT).sections.flatMap(
            (section) => section.fields
        );

        expect(fields.map(({ id }) => id)).not.toContain('destinationId');
        expect(fields.find(({ id }) => id === 'locationId')?.description).toContain(
            'El destino del evento es el de la ubicación'
        );
    });

    describe('contact fields (HOS-3880)', () => {
        const SAMPLE_VALUES: Readonly<Record<string, string>> = {
            'contactInfo.personalEmail': 'contacto@evento.com',
            'contactInfo.mobilePhone': '+54 9 11 1234-5678',
            'contactInfo.website': 'https://www.evento.com'
        };
        const contactIds = () =>
            createEventConsolidatedConfig(mockT)
                .sections.find((section) => section.id === 'contact-media')
                ?.fields.map(({ id }) => id);

        it('uses the contactInfo keys the API stores', () => {
            expect(contactIds()).toEqual(Object.keys(SAMPLE_VALUES));
        });

        it('every contact id is accepted and kept by EventPatchInputSchema', () => {
            for (const id of contactIds() ?? []) {
                // Arrange
                const [block, key] = id.split('.') as [string, string];
                const payload = { [block]: { [key]: SAMPLE_VALUES[id] ?? 'x' } };

                // Act
                const result = EventPatchInputSchema.safeParse(payload);

                // Assert: a stripped nested key would be a silent loss
                expect(result.success, id).toBe(true);
                expect(result.data, id).toEqual(payload);
            }
        });
    });

    describe('edition succession field (HOS-3086)', () => {
        const findField = () =>
            createEventConsolidatedConfig(mockT)
                .sections.flatMap((section) => section.fields)
                .find((field) => field.id === 'succeededByEventId');

        it('offers an event search to pick the next edition', () => {
            // Act
            const field = findField();

            // Assert
            expect(field?.type).toBe(FieldTypeEnum.EVENT_SELECT);
            expect(field?.label).toBe('admin-entities.eventSuccession.label');
            expect(field?.description).toBe('admin-entities.eventSuccession.description');
            expect(field?.placeholder).toBe('admin-entities.eventSuccession.placeholder');
            expect(field?.required).toBe(false);
            expect((field?.typeConfig as { searchMode?: string } | undefined)?.searchMode).toBe(
                'server'
            );
        });

        it('is editable with the same permission as editing the event', () => {
            // Act
            const field = findField();

            // Assert
            expect(field?.modes).toEqual(['view', 'edit']);
            expect(field?.permissions?.edit).toEqual([PermissionEnum.EVENT_UPDATE]);
        });

        it('sends null when cleared, so unlinking undoes the 301', () => {
            // Assert
            expect(findField()?.sendNullWhenCleared).toBe(true);
        });
    });
});
