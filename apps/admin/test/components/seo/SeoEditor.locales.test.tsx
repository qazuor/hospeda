/**
 * @file SeoEditor.locales.test.tsx
 * @description Per-locale SEO editing (HOS-3170).
 *
 * ES keeps saving `seo` exactly as before. EN and PT save `seoI18n`, one
 * locale at a time, with the `SeoSchema` bounds applied to that locale, and
 * their preview falls back to the text of THAT locale, never to Spanish.
 */

import type { Seo, SeoI18n } from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SeoEditor, type SeoEditorTranslations } from '@/components/seo/SeoEditor';

vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: vi.fn() })
}));

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) =>
            ({
                'admin-pages.seo.metaTitle': 'Meta title',
                'admin-pages.seo.metaDescription': 'Meta description',
                'admin-pages.seo.save': 'Save changes',
                'admin-pages.seo.translatedLocaleNote': 'Translated note',
                'zodError.common.seo.title.min': 'Title is too short'
            })[key] ?? key
    })
}));

const SPANISH = {
    title: 'Colón, Entre Ríos: termas y playas de río',
    description:
        'Descubrí Colón, sobre el río Uruguay: termas, playas de río, el Parque Nacional El Palmar y alojamientos.'
} as const;
const ENGLISH = {
    title: 'Colón, Entre Ríos: hot springs and river beaches',
    description:
        'Discover Colón on the Uruguay River: hot springs, river beaches, El Palmar National Park and places to stay.'
} as const;
const PORTUGUESE_TITLE = 'Colón, Entre Ríos: termas e praias de rio';

type SaveSeo = (seo: Seo | null) => Promise<unknown>;
type SaveSeoI18n = (seoI18n: SeoI18n | null) => Promise<unknown>;

function buildEditor({
    onSave,
    onSaveI18n,
    seoI18n
}: {
    readonly onSave: SaveSeo;
    readonly onSaveI18n: SaveSeoI18n;
    readonly seoI18n: SeoI18n;
}) {
    const translations: SeoEditorTranslations = {
        seoI18n,
        fallbacks: {
            en: {
                title: 'Colón',
                description: 'English summary.',
                previewUrl: 'https://hospeda.com.ar/en/destinos/colon/'
            },
            pt: {
                title: 'Colón (pt)',
                description: 'Resumo em português.',
                previewUrl: 'https://hospeda.com.ar/pt/destinos/colon/'
            }
        },
        onSave: onSaveI18n
    };
    return (
        <SeoEditor
            seo={SPANISH}
            fallbackTitle="Colón"
            fallbackDescription="Resumen en español."
            previewUrl="https://hospeda.com.ar/es/destinos/colon/"
            isSaving={false}
            onSave={onSave}
            translations={translations}
        />
    );
}

function renderEditor({
    onSave = vi.fn<SaveSeo>().mockResolvedValue(undefined),
    onSaveI18n = vi.fn<SaveSeoI18n>().mockResolvedValue(undefined)
}: {
    readonly onSave?: ReturnType<typeof vi.fn<SaveSeo>>;
    readonly onSaveI18n?: ReturnType<typeof vi.fn<SaveSeoI18n>>;
} = {}) {
    const { rerender } = render(buildEditor({ onSave, onSaveI18n, seoI18n: { en: ENGLISH } }));
    return { onSave, onSaveI18n, rerender };
}

describe('SeoEditor per-locale editing', () => {
    it('should show the Spanish override on ES and the stored English one on EN', () => {
        // Arrange
        renderEditor();

        // Assert: ES first.
        expect(screen.getByLabelText('Meta title')).toHaveValue(SPANISH.title);

        // Act
        fireEvent.click(screen.getByTestId('seo-locale-en'));

        // Assert
        expect(screen.getByLabelText('Meta title')).toHaveValue(ENGLISH.title);
        expect(screen.getByText('https://hospeda.com.ar/en/destinos/colon/')).toBeInTheDocument();
    });

    it('should preview the Portuguese fallback, never the Spanish override, when PT is empty', () => {
        // Arrange
        renderEditor();

        // Act
        fireEvent.click(screen.getByTestId('seo-locale-pt'));

        // Assert
        expect(screen.getByLabelText('Meta title')).toHaveValue('');
        expect(screen.getByTestId('seo-preview-title')).toHaveTextContent('Colón (pt) | Hospeda');
        expect(screen.getByTestId('seo-preview-title')).not.toHaveTextContent(SPANISH.title);
        expect(screen.getByTestId('seo-preview-description')).toHaveTextContent(
            'Resumo em português.'
        );
    });

    it('should save only the changed PT pair into seoI18n, never resending EN, and leave `seo` alone', async () => {
        // Arrange
        const { onSave, onSaveI18n } = renderEditor();
        fireEvent.click(screen.getByTestId('seo-locale-pt'));

        // Act
        fireEvent.change(screen.getByLabelText('Meta title'), {
            target: { value: PORTUGUESE_TITLE }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

        // Assert
        await waitFor(() => expect(onSaveI18n).toHaveBeenCalledTimes(1));
        expect(onSaveI18n).toHaveBeenCalledWith({ pt: { title: PORTUGUESE_TITLE } });
        expect(onSave).not.toHaveBeenCalled();
    });

    it('should send only the edited EN key, so a stale PT loaded by the page is never resent (HOS-3201)', async () => {
        // Arrange: the page loaded PT empty; an AI batch may fill it meanwhile.
        const { onSaveI18n } = renderEditor();
        fireEvent.click(screen.getByTestId('seo-locale-en'));
        const editedTitle = 'Colón, Entre Ríos: hot springs and beaches';

        // Act: change the EN title only.
        fireEvent.change(screen.getByLabelText('Meta title'), { target: { value: editedTitle } });
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

        // Assert: no PT key, and the untouched EN description is not resent either.
        await waitFor(() => expect(onSaveI18n).toHaveBeenCalledTimes(1));
        expect(onSaveI18n).toHaveBeenCalledWith({ en: { title: editedTitle } });
    });

    it('should keep the unsaved draft of another tab after saving one tab', async () => {
        // Arrange: a PT draft that is never saved, then an EN edit that is.
        const { onSave, onSaveI18n, rerender } = renderEditor();
        fireEvent.click(screen.getByTestId('seo-locale-pt'));
        fireEvent.change(screen.getByLabelText('Meta title'), {
            target: { value: PORTUGUESE_TITLE }
        });
        fireEvent.click(screen.getByTestId('seo-locale-en'));
        const savedEnglish = { ...ENGLISH, title: 'Colón, Entre Ríos: hot springs and beaches' };
        fireEvent.change(screen.getByLabelText('Meta title'), {
            target: { value: savedEnglish.title }
        });

        // Act: save EN, then the server answers with the new seoI18n.
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(onSaveI18n).toHaveBeenCalledTimes(1));
        rerender(buildEditor({ onSave, onSaveI18n, seoI18n: { en: savedEnglish } }));

        // Assert: EN shows the saved value and PT still holds its draft.
        expect(screen.getByLabelText('Meta title')).toHaveValue(savedEnglish.title);
        fireEvent.click(screen.getByTestId('seo-locale-pt'));
        expect(screen.getByLabelText('Meta title')).toHaveValue(PORTUGUESE_TITLE);
    });

    it('should apply the title bounds to a translated locale', () => {
        // Arrange
        const { onSaveI18n } = renderEditor();
        fireEvent.click(screen.getByTestId('seo-locale-en'));

        // Act
        fireEvent.change(screen.getByLabelText('Meta title'), { target: { value: 'Too short' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

        // Assert
        expect(onSaveI18n).not.toHaveBeenCalled();
        expect(screen.getByText('Title is too short')).toBeInTheDocument();
    });

    it('should keep saving ES into `seo`', async () => {
        // Arrange
        const { onSave, onSaveI18n } = renderEditor();

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

        // Assert
        await waitFor(() => expect(onSave).toHaveBeenCalledWith(SPANISH));
        expect(onSaveI18n).not.toHaveBeenCalled();
    });

    it('should not render locale tabs for an entity without translated SEO', () => {
        // Act
        render(
            <SeoEditor
                seo={SPANISH}
                fallbackTitle="Casa"
                fallbackDescription="Resumen."
                previewUrl="https://hospeda.com.ar/es/alojamientos/casa/"
                isSaving={false}
                onSave={vi.fn<SaveSeo>()}
            />
        );

        // Assert
        expect(screen.queryByTestId('seo-locale-en')).not.toBeInTheDocument();
    });
});
