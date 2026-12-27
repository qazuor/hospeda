import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { AccommodationSelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import { createEntitySelectField } from './create-entity-select-field';
import { loadAccommodationsByIds, loadInitialAccommodations, searchAccommodations } from './utils';

/** Picker of accommodations. */
export const AccommodationSelectField = createEntitySelectField<AccommodationSelectFieldConfig>({
    search: searchAccommodations,
    loadByIds: loadAccommodationsByIds,
    loadInitial: loadInitialAccommodations,
    labels: { displayName: 'AccommodationSelectField', entityType: EntityTypeEnum.ACCOMMODATION }
});
