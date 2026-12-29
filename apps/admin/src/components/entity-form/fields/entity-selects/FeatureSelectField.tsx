import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { FeatureSelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import {
    type CatalogFieldProps,
    createEntityMultiSelectField
} from './create-entity-multi-select-field';
import { loadAllFeatures, loadFeaturesByIds } from './utils';

/** Props for the feature catalog picker. */
export type FeatureSelectFieldProps = CatalogFieldProps<FeatureSelectFieldConfig>;

/** Multi-select for the feature catalog. */
export const FeatureSelectField = createEntityMultiSelectField<FeatureSelectFieldConfig>({
    entityType: EntityTypeEnum.FEATURE,
    displayName: 'FeatureSelectField',
    loadAll: loadAllFeatures,
    loadByIds: loadFeaturesByIds
});
