/**
 * @file SeoForm.client.tsx
 * @description Shared form island for the three listing SEO editors.
 */

import { EditorSaveBar } from '@/components/account/editor-shell/EditorSaveBar';
import { updateListingSeo } from '@/lib/api/listing-seo';
import type { SupportedLocale } from '@/lib/i18n';
import { AccommodationSeoSchema } from '../accommodation-edit-form.schema';
import { ACCOMMODATION_FIELD_ID_SUFFIXES, ACCOMMODATION_FIELD_PREFIX } from '../field-ids';
import { SeoSection, type SeoSectionProps } from '../SeoSection.client';
import { useAccommodationSectionForm } from '../use-accommodation-section-form';
import styles from './SectionForm.module.css';

/** The fields this page owns. Nothing else can reach the PATCH body. */
const OWN_FIELDS = ['seoTitle', 'seoDescription'] as const;

interface SeoFormProps {
    readonly locale: SupportedLocale;
    readonly listingId: string;
    readonly initialData: SeoSectionProps['data'];
    readonly vertical: NonNullable<SeoSectionProps['vertical']>;
}

/**
 * SEO override form for one owner listing.
 *
 * @param props - Locale, id, and the loaded entity.
 */
export function SeoForm({ locale, listingId, initialData, vertical }: SeoFormProps) {
    const fieldIdPrefix = vertical === 'accommodation' ? ACCOMMODATION_FIELD_PREFIX : 'listing';
    const form = useAccommodationSectionForm({
        locale,
        accommodationId: listingId,
        initialValues: initialData,
        ownFields: OWN_FIELDS,
        schema: AccommodationSeoSchema,
        fieldIdPrefix,
        update:
            vertical === 'accommodation'
                ? undefined
                : (input) => updateListingSeo({ ...input, vertical })
    });

    return (
        <form
            className={styles.form}
            onSubmit={form.handleSubmit}
            noValidate
        >
            <SeoSection
                locale={locale}
                vertical={vertical}
                fieldIdPrefix={fieldIdPrefix}
                data={form.values}
                errors={form.fieldErrors}
                onFieldChange={(field, value) => form.setValue(field, value)}
            />

            <EditorSaveBar
                locale={locale}
                errorMessage={form.formError}
                saveRef={form.saveRef}
                isDirty={form.isDirty}
                onSave={form.save}
                onDiscard={form.discard}
                idPrefix={fieldIdPrefix}
                suffixes={ACCOMMODATION_FIELD_ID_SUFFIXES}
            />
        </form>
    );
}
