/**
 * TranslationSection — connects TranslationStatus to real entity data (SPEC-212 T-016).
 *
 * Reads i18n field values and metadata from an entity object, then
 * renders TranslationStatus with the appropriate state per field+locale.
 * Calls the translate API and override API on user actions.
 *
 * @module features/content/components/TranslationSection
 */

import { PermissionEnum } from '@repo/schemas';
import { useCallback, useMemo } from 'react';
import {
    SectionAccordion,
    SectionAccordionItem
} from '@/components/entity-form/accordion/SectionAccordion';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { fetchApi } from '@/lib/api/client';
import { describeError } from '@/lib/errors';
import { TranslationStatus } from './TranslationStatus';
import {
    deriveTranslationFieldStates,
    type TranslationSectionEntityType
} from './translation-section.fields';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface TranslationSectionProps {
    /** HOS-2658: venue and experience added (venue also carries `entryNote`). */
    entityType: TranslationSectionEntityType;
    entityId: string;
    entity: Record<string, unknown>;
}

/** What the panel reads of the translate answer. Both counts are by field and language. */
interface TranslateOutcome {
    readonly data: { readonly succeededCount: number; readonly failedCount: number };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function TranslationSection({ entityType, entityId, entity }: TranslationSectionProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    // What the translate API asks for: without it the section only shows the state.
    const canTranslate = useHasPermission(PermissionEnum.AI_TRANSLATION_MANAGE);

    // Derive translation states from entity data
    const fieldStates = useMemo(
        () => deriveTranslationFieldStates({ entityType, entity }),
        [entity, entityType]
    );

    const handleTranslateNow = useCallback(
        async (fieldType: string) => {
            try {
                // fetchApi targets the API server (admin and API are separate
                // origins) and throws on a non-2xx response.
                const { data: answer } = await fetchApi<TranslateOutcome>({
                    path: '/api/v1/admin/ai/translate',
                    method: 'POST',
                    // The admin edit form works in Spanish; the backend fills the
                    // missing en/pt locales from it.
                    body: { entityType, entityId, sourceLocale: 'es' }
                });
                const { succeededCount, failedCount } = answer.data;

                // A total failure answers 500, so here at least one part was saved. No reload:
                // it would take the warning off the screen before it can be read.
                if (failedCount > 0) {
                    addToast({
                        title: t('admin-common.aiTranslate.partialTitle'),
                        message: t('admin-common.aiTranslate.partialMessage', {
                            succeeded: succeededCount,
                            failed: failedCount
                        }),
                        variant: 'warning'
                    });
                    return;
                }
                if (succeededCount === 0) {
                    addToast({
                        message: t('admin-common.aiTranslate.nothingToTranslate'),
                        variant: 'info'
                    });
                    return;
                }

                addToast({
                    title: t('admin-common.aiTranslate.batchComplete'),
                    message: `${fieldType} translated successfully`,
                    variant: 'success'
                });
                setTimeout(() => window.location.reload(), 1000);
            } catch (error) {
                addToast({
                    title: t('admin-common.aiTranslate.batchError'),
                    message: describeError({
                        error,
                        t,
                        fallback: t('admin-common.aiTranslate.error.default')
                    }),
                    variant: 'error'
                });
            }
        },
        [entityType, entityId, addToast, t]
    );

    const handleOverrideSaved = useCallback(
        async (fieldType: string, locale: string, value: string) => {
            try {
                await fetchApi({
                    path: '/api/v1/admin/ai/translate/override',
                    method: 'PUT',
                    body: { entityType, entityId, locale, fieldType, value }
                });

                addToast({
                    title: t('admin-common.aiTranslate.overrideSaved'),
                    message: `${fieldType} (${locale.toUpperCase()}) updated`,
                    variant: 'success'
                });
                setTimeout(() => window.location.reload(), 1000);
            } catch (error) {
                addToast({
                    title: t('admin-common.aiTranslate.error.default'),
                    message: describeError({
                        error,
                        t,
                        fallback: t('admin-common.aiTranslate.error.default')
                    }),
                    variant: 'error'
                });
            }
        },
        [entityType, entityId, addToast, t]
    );

    // Compact one-line summary shown while the section is collapsed: number of
    // target-locale slots still missing a translation, or the locale codes when
    // everything is filled.
    const collapsedSummary = useMemo(() => {
        let pending = 0;
        for (const field of fieldStates) {
            for (const locale of Object.values(field.locales)) {
                if (!locale.value) pending += 1;
            }
        }
        return pending === 0 ? 'EN · PT' : `${pending} ${t('admin-common.aiTranslate.pending')}`;
    }, [fieldStates, t]);

    return (
        <SectionAccordion>
            <SectionAccordionItem
                id="translations"
                title={t('admin-common.aiTranslate.status')}
                collapsedSummary={collapsedSummary}
                defaultCollapsed={true}
            >
                <TranslationStatus
                    fields={fieldStates}
                    onTranslateNow={handleTranslateNow}
                    onOverrideSaved={handleOverrideSaved}
                    variant="section"
                    readOnly={!canTranslate}
                />
            </SectionAccordionItem>
        </SectionAccordion>
    );
}
