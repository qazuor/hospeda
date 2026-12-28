import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { EventLocationSelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import { createEntitySelectField } from './create-entity-select-field';
import { loadEventLocationsByIds, loadInitialEventLocations, searchEventLocations } from './utils';

/** Picker of event locations. */
export const EventLocationSelectField = createEntitySelectField<EventLocationSelectFieldConfig>({
    search: searchEventLocations,
    loadByIds: loadEventLocationsByIds,
    loadInitial: loadInitialEventLocations,
    labels: { displayName: 'EventLocationSelectField', entityType: EntityTypeEnum.EVENT_LOCATION }
});
