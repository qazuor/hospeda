import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { AmenitySelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import {
    type CatalogFieldProps,
    createEntityMultiSelectField
} from './create-entity-multi-select-field';
import { loadAllAmenities, loadAmenitiesByIds } from './utils';

/** Props for the amenity catalog picker. */
export type AmenitySelectFieldProps = CatalogFieldProps<AmenitySelectFieldConfig>;

/** Multi-select for the amenity catalog. */
export const AmenitySelectField = createEntityMultiSelectField<AmenitySelectFieldConfig>({
    entityType: EntityTypeEnum.AMENITY,
    displayName: 'AmenitySelectField',
    loadAll: loadAllAmenities,
    loadByIds: loadAmenitiesByIds
});
