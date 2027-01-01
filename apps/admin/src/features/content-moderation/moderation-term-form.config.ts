import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { ConsolidatedEntityConfig } from '@/features/accommodations/types/consolidated-config.types';
import type { useTranslations } from '@/hooks/use-translations';
import {
    buildModerationCategoryOptions,
    buildModerationTermKindOptions
} from './moderation-term-options';

/** Builds the common fields for the moderation-term create form. */
export function createModerationTermFormConfig(
    t: ReturnType<typeof useTranslations>['t']
): ConsolidatedEntityConfig {
    const { options: kindOptions } = buildModerationTermKindOptions({ t });
    const { options: categoryOptions } = buildModerationCategoryOptions({ t });
    return {
        sections: [
            {
                id: 'basic-info',
                title: t('content-moderation.terms.title'),
                layout: LayoutTypeEnum.GRID,
                modes: ['create', 'edit', 'view'],
                fields: [
                    {
                        id: 'term',
                        label: t('content-moderation.terms.form.termLabel'),
                        type: FieldTypeEnum.TEXT,
                        required: true,
                        placeholder: t('content-moderation.terms.form.termPlaceholder')
                    },
                    {
                        id: 'kind',
                        label: t('content-moderation.terms.form.kindLabel'),
                        type: FieldTypeEnum.SELECT,
                        required: true,
                        typeConfig: { options: kindOptions }
                    },
                    {
                        id: 'category',
                        label: t('content-moderation.terms.form.categoryLabel'),
                        type: FieldTypeEnum.SELECT,
                        required: true,
                        typeConfig: { options: categoryOptions }
                    },
                    {
                        id: 'severity',
                        label: t('content-moderation.terms.form.severityLabel'),
                        type: FieldTypeEnum.NUMBER,
                        defaultValue: 1.0,
                        typeConfig: { type: 'NUMBER', min: 0, max: 1, step: 0.1 }
                    },
                    {
                        id: 'enabled',
                        label: t('content-moderation.terms.form.enabledLabel'),
                        type: FieldTypeEnum.SWITCH,
                        defaultValue: true
                    }
                ]
            }
        ],
        metadata: {
            entityName: t('content-moderation.terms.singular'),
            entityNamePlural: t('content-moderation.terms.plural')
        }
    };
}
