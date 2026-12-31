import { EntityTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { DestinationSelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import {
    type CreatedEntitySelectFieldProps,
    createEntitySelectField
} from './create-entity-select-field';
import { loadAllDestinations, loadDestinationsByIds, searchDestinations } from './utils';

/** Props for the destination picker. */
export type DestinationSelectFieldProps =
    CreatedEntitySelectFieldProps<DestinationSelectFieldConfig>;

/** Destination picker with server search and stored-label hydration. */
export const DestinationSelectField = createEntitySelectField<DestinationSelectFieldConfig>({
    search: searchDestinations,
    loadByIds: loadDestinationsByIds,
    loadInitial: loadAllDestinations,
    labels: { displayName: 'DestinationSelectField', entityType: EntityTypeEnum.DESTINATION }
});
