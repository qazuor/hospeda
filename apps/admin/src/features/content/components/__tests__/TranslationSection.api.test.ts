/**
 * Regression guard for the SPEC-212 TranslationSection API wiring.
 *
 * A browser smoke found that the admin "Translate now" / override actions used a
 * raw, RELATIVE `fetch('/api/v1/...')` — which resolves against the admin origin,
 * not the API server (admin and API are separate origins), and pointed at a
 * non-existent `POST /api/v1/admin/ai/translate` endpoint. Both actions were
 * therefore broken in any real deployment.
 *
 * These source-level assertions lock in the fix: the component must use the
 * `fetchApi` client (which targets the API base URL) and the correct endpoints.
 *
 * @module features/content/components/__tests__/TranslationSection.api
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { TranslationSection } from '../TranslationSection';
import { deriveTranslationFieldStates, TRANSLATABLE_FIELDS } from '../translation-section.fields';

const mocks = vi.hoisted(() => ({ fetchApi: vi.fn(), addToast: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: mocks.fetchApi }));
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: mocks.addToast })
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => true }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
            [key, ...Object.values(params ?? {})].join(' ')
    })
}));

const src = readFileSync(resolve(__dirname, '../TranslationSection.tsx'), 'utf8');

describe('TranslationSection API wiring (SPEC-212)', () => {
    it('uses the fetchApi client (targets the API server), not raw fetch', () => {
        expect(src).toContain("import { fetchApi } from '@/lib/api/client'");
        expect(src).toMatch(/await fetchApi[<(]/);
        // No raw relative fetch() to /api — that hits the admin origin, not the API.
        expect(src).not.toMatch(/fetch\(\s*['"]\/api\//);
    });

    it('translates a single entity via the admin translate endpoint (POST)', () => {
        expect(src).toContain("path: '/api/v1/admin/ai/translate'");
        expect(src).toContain("method: 'POST'");
    });

    it('saves a manual override via the override endpoint (PUT)', () => {
        expect(src).toContain("path: '/api/v1/admin/ai/translate/override'");
        expect(src).toContain("method: 'PUT'");
    });
});

describe('TranslationSection venue and experience (HOS-2658 AC-30)', () => {
    it('lists the vertical field set: entryNote only on venue', () => {
        expect(TRANSLATABLE_FIELDS.venue).toEqual([
            'name',
            'summary',
            'description',
            'richDescription',
            'entryNote'
        ]);
        expect(TRANSLATABLE_FIELDS.experience).toEqual([
            'name',
            'summary',
            'description',
            'richDescription'
        ]);
        expect(TRANSLATABLE_FIELDS.accommodation).not.toContain('entryNote');
    });

    it('derives the venue entryNote pair from entryNoteI18n and its meta', () => {
        // Arrange
        const entity = {
            nameI18n: { es: 'La Parrilla', en: 'The Grill', pt: '' },
            entryNoteI18n: { es: 'Gratis hasta la 1', en: 'Free until 1am', pt: '' },
            translationMeta: {
                entryNote: {
                    en: { autoTranslated: false, translatedAt: '2026-11-20T10:00:00.000Z' }
                }
            }
        };

        // Act
        const states = deriveTranslationFieldStates({ entityType: 'venue', entity });

        // Assert
        expect(states.map((state) => state.fieldType)).toEqual(TRANSLATABLE_FIELDS.venue);
        expect(states.find((state) => state.fieldType === 'entryNote')).toEqual({
            fieldType: 'entryNote',
            locales: {
                en: {
                    value: 'Free until 1am',
                    autoTranslated: false,
                    translatedAt: '2026-11-20T10:00:00.000Z'
                },
                pt: { value: '', autoTranslated: false, translatedAt: undefined }
            }
        });
        expect(states.find((state) => state.fieldType === 'name')).toEqual({
            fieldType: 'name',
            locales: {
                en: { value: 'The Grill', autoTranslated: true, translatedAt: undefined },
                pt: { value: '', autoTranslated: false, translatedAt: undefined }
            }
        });
    });

    it('renders an experience with no i18n columns as four empty fields', () => {
        // Act
        const states = deriveTranslationFieldStates({ entityType: 'experience', entity: {} });

        // Assert
        expect(states).toHaveLength(4);
        for (const state of states) {
            expect(state.locales).toEqual({
                en: { value: '', autoTranslated: false, translatedAt: undefined },
                pt: { value: '', autoTranslated: false, translatedAt: undefined }
            });
        }
    });

    it('is mounted on the admin venue and experience edit pages', () => {
        // Arrange
        const venuePage = readFileSync(
            resolve(__dirname, '../../../../routes/_authed/catalogo/comer-y-salir/$id_.edit.tsx'),
            'utf8'
        );
        const experiencePage = readFileSync(
            resolve(__dirname, '../../../../routes/_authed/catalogo/experiencias/$id_.edit.tsx'),
            'utf8'
        );

        // Assert
        expect(venuePage).toMatch(/<TranslationSection\s+entityType="venue"/);
        expect(experiencePage).toMatch(/<TranslationSection\s+entityType="experience"/);
    });
});

describe('TranslationSection SEO fields (HOS-3189)', () => {
    it('registers seoTitle and seoDescription for destination, event and post only', () => {
        for (const entityType of ['destination', 'event', 'post'] as const) {
            expect(TRANSLATABLE_FIELDS[entityType].slice(-2)).toEqual([
                'seoTitle',
                'seoDescription'
            ]);
        }
        for (const entityType of [
            'accommodation',
            'pointOfInterest',
            'venue',
            'experience'
        ] as const) {
            expect(TRANSLATABLE_FIELDS[entityType]).not.toContain('seoTitle');
        }
    });

    it('derives the SEO pairs from seoI18n.<locale>.<key> and their meta', () => {
        // Arrange
        const entity = {
            seoI18n: {
                en: { title: 'Colón, Entre Ríos: beaches, hot springs and more' },
                pt: {
                    description:
                        'Planeje sua viagem a Colón: praias de rio, termas, o parque nacional e mais.'
                }
            },
            translationMeta: {
                seoTitle: {
                    en: { autoTranslated: false, translatedAt: '2026-12-21T10:00:00.000Z' }
                }
            }
        };

        // Act
        const states = deriveTranslationFieldStates({ entityType: 'destination', entity });

        // Assert
        expect(states.find((state) => state.fieldType === 'seoTitle')).toEqual({
            fieldType: 'seoTitle',
            locales: {
                en: {
                    value: 'Colón, Entre Ríos: beaches, hot springs and more',
                    autoTranslated: false,
                    translatedAt: '2026-12-21T10:00:00.000Z'
                },
                pt: { value: '', autoTranslated: false, translatedAt: undefined }
            }
        });
        expect(states.find((state) => state.fieldType === 'seoDescription')).toEqual({
            fieldType: 'seoDescription',
            locales: {
                en: { value: '', autoTranslated: false, translatedAt: undefined },
                pt: {
                    value: 'Planeje sua viagem a Colón: praias de rio, termas, o parque nacional e mais.',
                    autoTranslated: true,
                    translatedAt: undefined
                }
            }
        });
    });

    it('renders empty SEO pairs when a Spanish seo exists but nothing is translated', () => {
        // Act
        const states = deriveTranslationFieldStates({
            entityType: 'post',
            entity: {
                seo: {
                    description:
                        'Una descripción SEO en español con el largo suficiente para el schema.'
                },
                seoI18n: null
            }
        });

        // Assert
        expect(states.find((state) => state.fieldType === 'seoDescription')?.locales).toEqual({
            en: { value: '', autoTranslated: false, translatedAt: undefined },
            pt: { value: '', autoTranslated: false, translatedAt: undefined }
        });
        expect(states.map((state) => state.fieldType)).not.toContain('seoTitle');
    });

    it('lists no SEO field when there is no Spanish seo and nothing translated', () => {
        // Act
        const states = deriveTranslationFieldStates({
            entityType: 'event',
            entity: { seo: null, seoI18n: null }
        });

        // Assert
        expect(states.map((state) => state.fieldType)).toEqual(['name', 'summary', 'description']);
    });

    it('labels the SEO fields in the status list and in the override modal', () => {
        // Arrange
        const statusSrc = readFileSync(resolve(__dirname, '../TranslationStatus.tsx'), 'utf8');
        const modalSrc = readFileSync(
            resolve(__dirname, '../TranslationOverrideModal.tsx'),
            'utf8'
        );

        // Assert
        for (const source of [statusSrc, modalSrc]) {
            expect(source).toContain('admin-common.aiTranslate.field.seoTitle');
            expect(source).toContain('admin-common.aiTranslate.field.seoDescription');
        }
    });
});

describe('TranslationSection outcome of «Traducir ahora» (HOS-3959)', () => {
    const reload = vi.fn();

    beforeEach(() => {
        mocks.fetchApi.mockReset();
        mocks.addToast.mockReset();
        reload.mockReset();
        vi.stubGlobal('location', { ...window.location, reload });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    /** Asks for the translation, waits for the notice and lets any scheduled reload run. */
    async function translateNow() {
        render(
            createElement(TranslationSection, {
                entityType: 'experience',
                entityId: 'e1',
                entity: { nameI18n: { es: 'Kayak' } }
            })
        );
        fireEvent.click(screen.getByTestId('accordion-header-translations'));
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        const [button] = screen.getAllByText('admin-common.aiTranslate.translateNow');
        if (!button) throw new Error('Expected a translate button');
        fireEvent.click(button);
        await vi.waitFor(() => expect(mocks.addToast).toHaveBeenCalledTimes(1));
        vi.advanceTimersByTime(60_000);
    }

    const answer = (counts: { succeededCount: number; failedCount: number }) =>
        mocks.fetchApi.mockResolvedValue({
            status: 200,
            data: { success: true, data: { entityId: 'e1', translations: [], ...counts } }
        });

    it('warns with both counts when one part failed, and keeps the warning on screen', async () => {
        answer({ succeededCount: 3, failedCount: 1 });

        await translateNow();

        expect(mocks.addToast).toHaveBeenCalledWith({
            title: 'admin-common.aiTranslate.partialTitle',
            message: 'admin-common.aiTranslate.partialMessage 3 1',
            variant: 'warning'
        });
        expect(reload).not.toHaveBeenCalled();
    });

    it('says there was nothing to translate instead of confirming a translation', async () => {
        answer({ succeededCount: 0, failedCount: 0 });

        await translateNow();

        expect(mocks.addToast).toHaveBeenCalledWith({
            message: 'admin-common.aiTranslate.nothingToTranslate',
            variant: 'info'
        });
        expect(reload).not.toHaveBeenCalled();
    });

    it('confirms and reloads when everything was translated', async () => {
        answer({ succeededCount: 4, failedCount: 0 });

        await translateNow();

        expect(mocks.addToast).toHaveBeenCalledWith(
            expect.objectContaining({ variant: 'success' })
        );
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('says it failed when nothing could be translated', async () => {
        mocks.fetchApi.mockRejectedValue(new ApiError('Translation failed', { status: 500 }));

        await translateNow();

        expect(mocks.addToast).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'admin-common.aiTranslate.batchError',
                variant: 'error'
            })
        );
        expect(reload).not.toHaveBeenCalled();
    });
});
