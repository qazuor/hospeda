import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { EventSelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import { createEntitySelectField } from './create-entity-select-field';
import { loadEventsByIds, loadInitialEvents, searchEvents } from './utils';

/** Picker of events. */
export const EventSelectField = createEntitySelectField<EventSelectFieldConfig>({
    search: searchEvents,
    loadByIds: loadEventsByIds,
    loadInitial: loadInitialEvents,
    labels: { displayName: 'EventSelectField', entityType: EntityTypeEnum.EVENT }
});
