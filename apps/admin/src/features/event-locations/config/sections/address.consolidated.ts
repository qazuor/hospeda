import { PermissionEnum } from '@repo/schemas';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { ConsolidatedSectionConfig } from '@/features/destinations/types/consolidated-config.types';

/**
 * Consolidated configuration for the Address section of event location
 */
export const createAddressConsolidatedSection = (): ConsolidatedSectionConfig => ({
    id: 'address',
    title: 'Dirección',
    description: 'La ciudad sale del destino que elijas',
    layout: LayoutTypeEnum.GRID,
    modes: ['view', 'edit', 'create'],
    permissions: {
        view: [PermissionEnum.EVENT_LOCATION_VIEW],
        edit: [PermissionEnum.EVENT_LOCATION_UPDATE]
    },
    fields: [
        {
            id: 'street',
            type: FieldTypeEnum.TEXT,
            required: false,
            modes: ['view', 'edit', 'create'],
            label: 'Calle',
            description: 'Nombre de la calle',
            placeholder: 'Av. Principal',
            permissions: {
                view: [PermissionEnum.EVENT_LOCATION_VIEW],
                edit: [PermissionEnum.EVENT_LOCATION_UPDATE]
            },
            typeConfig: {
                // Mirrors EventLocationAddressSchema.street (150 since HOS-300).
                maxLength: 150,
                minLength: 2
            }
        },
        {
            id: 'number',
            type: FieldTypeEnum.TEXT,
            required: false,
            modes: ['view', 'edit', 'create'],
            label: 'Número',
            description: 'Número de calle',
            placeholder: '123',
            permissions: {
                view: [PermissionEnum.EVENT_LOCATION_VIEW],
                edit: [PermissionEnum.EVENT_LOCATION_UPDATE]
            },
            typeConfig: {
                maxLength: 10,
                minLength: 1
            }
        },
        {
            id: 'floor',
            type: FieldTypeEnum.TEXT,
            required: false,
            modes: ['view', 'edit', 'create'],
            label: 'Piso',
            description: 'Piso del edificio',
            placeholder: '1',
            permissions: {
                view: [PermissionEnum.EVENT_LOCATION_VIEW],
                edit: [PermissionEnum.EVENT_LOCATION_UPDATE]
            },
            typeConfig: {
                maxLength: 10,
                minLength: 1
            }
        },
        {
            id: 'apartment',
            type: FieldTypeEnum.TEXT,
            required: false,
            modes: ['view', 'edit', 'create'],
            label: 'Departamento',
            description: 'Número o letra del departamento',
            placeholder: 'A',
            permissions: {
                view: [PermissionEnum.EVENT_LOCATION_VIEW],
                edit: [PermissionEnum.EVENT_LOCATION_UPDATE]
            },
            typeConfig: {
                maxLength: 10,
                minLength: 1
            }
        },
        {
            // The city belongs to the destination (SPEC-095): shown, never typed.
            id: 'cityDestination.name',
            type: FieldTypeEnum.TEXT,
            required: false,
            modes: ['view'],
            label: 'Ciudad',
            permissions: {
                view: [PermissionEnum.EVENT_LOCATION_VIEW]
            }
        },
        {
            id: 'coordinates',
            type: FieldTypeEnum.COORDINATES,
            required: false,
            modes: ['view', 'edit', 'create'],
            label: 'Coordenadas',
            description:
                'Punto en el mapa. Arrastrá el marcador o hacé click para ubicarlo. También podés ingresar latitud y longitud manualmente.',
            permissions: {
                view: [PermissionEnum.EVENT_LOCATION_VIEW],
                edit: [PermissionEnum.EVENT_LOCATION_UPDATE]
            },
            typeConfig: {
                type: 'COORDINATES',
                addressFields: {
                    street: 'street',
                    number: 'number',
                    cityContext: 'cityDestination.name'
                },
                geocodingCountryCodes: ['ar']
            }
        }
    ]
});
