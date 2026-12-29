import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { EventOrganizerSelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import {
    type CreatedEntitySelectFieldProps,
    createEntitySelectField
} from './create-entity-select-field';
import {
    loadEventOrganizersByIds,
    loadInitialEventOrganizers,
    searchEventOrganizers
} from './utils';

/** Props for the event organizer picker. */
export type EventOrganizerSelectFieldProps =
    CreatedEntitySelectFieldProps<EventOrganizerSelectFieldConfig>;

/** Event organizer picker with server search and stored-label hydration. */
export const EventOrganizerSelectField = createEntitySelectField<EventOrganizerSelectFieldConfig>({
    search: searchEventOrganizers,
    loadByIds: loadEventOrganizersByIds,
    loadInitial: loadInitialEventOrganizers,
    labels: { displayName: 'EventOrganizerSelectField', entityType: EntityTypeEnum.EVENT_ORGANIZER }
});
