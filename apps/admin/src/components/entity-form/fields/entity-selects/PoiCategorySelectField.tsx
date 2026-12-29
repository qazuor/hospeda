import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { PoiCategorySelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import {
    type CatalogFieldProps,
    createEntityMultiSelectField
} from './create-entity-multi-select-field';
import { loadAllPoiCategories, loadPoiCategoriesByIds } from './utils';

/** Props for the POI category catalog picker. */
export type PoiCategorySelectFieldProps = CatalogFieldProps<PoiCategorySelectFieldConfig>;

/** Multi-select for the POI category catalog. */
export const PoiCategorySelectField = createEntityMultiSelectField<PoiCategorySelectFieldConfig>({
    entityType: EntityTypeEnum.POI_CATEGORY,
    displayName: 'PoiCategorySelectField',
    loadAll: loadAllPoiCategories,
    loadByIds: loadPoiCategoriesByIds
});
