import { DestinationTypeEnum, PermissionEnum } from '@repo/schemas';
import {
    FieldTypeEnum,
    LayoutTypeEnum,
    RichTextFeatureEnum
} from '@/components/entity-form/enums/form-config.enums';
import type { ConsolidatedSectionConfig } from '../../types/consolidated-config.types';

/**
 * Consolidated configuration for the Basic Info section of destination
 */
export const createBasicInfoConsolidatedSection = (): ConsolidatedSectionConfig => ({
    id: 'basic-info',
    title: 'Información Básica',
    description: 'Detalles principales del destino',
    layout: LayoutTypeEnum.GRID,
    modes: ['view', 'edit', 'create'],
    permissions: {
        view: [PermissionEnum.DESTINATION_VIEW_ALL],
        edit: [PermissionEnum.DESTINATION_UPDATE]
    },
    fields: [
        {
            id: 'name',
            type: FieldTypeEnum.TEXT,
            required: true,
            modes: ['view', 'edit', 'create'],
            label: 'Nombre',
            description: 'Nombre del destino turístico',
            placeholder: 'Ingresa el nombre del destino',
            permissions: {
                view: [PermissionEnum.DESTINATION_VIEW_ALL],
                edit: [PermissionEnum.DESTINATION_UPDATE]
            },
            typeConfig: {
                maxLength: 100,
                minLength: 3
            }
        },
        {
            id: 'slug',
            type: FieldTypeEnum.TEXT,
            required: true,
            modes: ['view', 'edit', 'create'],
            label: 'URL Amigable',
            description: 'URL amigable para el destino',
            placeholder: 'nombre-del-destino',
            permissions: {
                view: [PermissionEnum.DESTINATION_VIEW_ALL],
                edit: [PermissionEnum.DESTINATION_SLUG_MANAGE]
            },
            typeConfig: {
                maxLength: 50,
                minLength: 3,
                pattern: '^[a-z0-9-]+$'
            }
        },
        {
            id: 'destinationType',
            type: FieldTypeEnum.SELECT,
            required: true,
            modes: ['view', 'edit', 'create'],
            label: 'Tipo de Destino',
            description: 'Tipo de destino en la jerarquía geográfica',
            permissions: {
                view: [PermissionEnum.DESTINATION_VIEW_ALL],
                edit: [PermissionEnum.DESTINATION_UPDATE]
            },
            typeConfig: {
                options: [
                    { value: DestinationTypeEnum.COUNTRY, label: 'País' },
                    { value: DestinationTypeEnum.REGION, label: 'Región' },
                    { value: DestinationTypeEnum.PROVINCE, label: 'Provincia' },
                    { value: DestinationTypeEnum.DEPARTMENT, label: 'Departamento' },
                    { value: DestinationTypeEnum.CITY, label: 'Ciudad' },
                    { value: DestinationTypeEnum.TOWN, label: 'Localidad' },
                    { value: DestinationTypeEnum.NEIGHBORHOOD, label: 'Barrio' }
                ]
            }
        },
        {
            id: 'summary',
            type: FieldTypeEnum.TEXTAREA,
            required: true,
            modes: ['view', 'edit', 'create'],
            label: 'Resumen',
            description: 'Descripción breve del destino',
            placeholder: 'Breve resumen del destino',
            permissions: {
                view: [PermissionEnum.DESTINATION_VIEW_ALL],
                edit: [PermissionEnum.DESTINATION_UPDATE]
            },
            typeConfig: {
                minRows: 2,
                maxLength: 300,
                minLength: 10
            }
        },
        {
            id: 'description',
            type: FieldTypeEnum.RICH_TEXT,
            required: true,
            modes: ['view', 'edit', 'create'],
            label: 'Descripción',
            description: 'Descripción detallada del destino',
            placeholder: 'Descripción completa del destino',
            permissions: {
                view: [PermissionEnum.DESTINATION_VIEW_ALL],
                edit: [PermissionEnum.DESTINATION_UPDATE]
            },
            // SPEC-187 FR-5: full toolbar set INCLUDING LINK.
            typeConfig: {
                type: 'RICH_TEXT',
                maxLength: 2000,
                minLength: 30,
                allowedFeatures: [
                    RichTextFeatureEnum.BOLD,
                    RichTextFeatureEnum.ITALIC,
                    RichTextFeatureEnum.UNDERLINE,
                    RichTextFeatureEnum.LIST,
                    RichTextFeatureEnum.ORDERED_LIST,
                    RichTextFeatureEnum.HEADING,
                    RichTextFeatureEnum.QUOTE,
                    RichTextFeatureEnum.LINK
                ]
            }
        },
        {
            id: 'isFeatured',
            type: FieldTypeEnum.SWITCH,
            required: false,
            modes: ['view', 'edit'],
            label: 'Destacado',
            description: 'Marcar como destino destacado',
            permissions: {
                view: [PermissionEnum.DESTINATION_VIEW_ALL],
                edit: [PermissionEnum.DESTINATION_FEATURED_TOGGLE]
            },
            typeConfig: {}
        }
    ]
});
