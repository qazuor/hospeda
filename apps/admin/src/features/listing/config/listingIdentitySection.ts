/**
 * @file listingIdentitySection.ts
 * Builder for the SHARED listing identity section (venue and experience).
 * Split out of `listingSections.ts` (500-line limit); see that file for the
 * overall contract of the shared listing sections.
 */

import { RoleEnum } from '@repo/schemas';
import {
    FieldTypeEnum,
    LayoutTypeEnum,
    RichTextFeatureEnum
} from '@/components/entity-form/enums/form-config.enums';
import type { ConsolidatedSectionConfig } from '@/features/accommodations/types/consolidated-config.types';
import type { useTranslations } from '@/hooks/use-translations';
import { permissionsForVertical } from './listingVerticalPermissions';

/** Translation function accepted by the section builders. */
type TranslationFn = ReturnType<typeof useTranslations>['t'];

// ---------------------------------------------------------------------------
// Identity section
// ---------------------------------------------------------------------------

/**
 * Returns the SHARED admin-identity section for any listing.
 *
 * Contains: name, slug, summary, description, richDescription, destinationId,
 * ownerId, moderationNotes,
 * rejectionReason.
 *
 * Visible in all three modes (`view`, `edit`, `create`), except state/
 * moderation fields which are view/edit-only (defaults are set by the backend
 * on creation).
 *
 * Permissions: the vertical's VIEW_ALL to view and EDIT_ALL to edit admin-only
 * fields.
 *
 * @param vertical - The listing vertical.
 * @param t - Translation function (the owner field copy is localized, HOS-1385).
 * @returns A `ConsolidatedSectionConfig` for the listing identity section.
 */
export function createListingIdentitySection(
    vertical: 'venue' | 'experience',
    t: TranslationFn
): ConsolidatedSectionConfig {
    const permissions = permissionsForVertical(vertical);
    return {
        id: 'listing-identity',
        title: 'Identidad',
        description: 'Datos de identidad del comercio / listado',
        layout: LayoutTypeEnum.GRID,
        modes: ['view', 'edit', 'create'],
        permissions: {
            view: [permissions.view],
            edit: [permissions.editAll]
        },
        fields: [
            // ------------------------------------------------------------------
            // Core text identity
            // ------------------------------------------------------------------
            {
                id: 'name',
                type: FieldTypeEnum.TEXT,
                required: true,
                modes: ['view', 'edit', 'create'],
                label: 'Nombre',
                description: 'Nombre del comercio o listado (2–100 caracteres)',
                placeholder: 'Ingresá el nombre del comercio',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.editAll]
                },
                typeConfig: {
                    minLength: 2,
                    maxLength: 100
                }
            },
            {
                id: 'slug',
                type: FieldTypeEnum.TEXT,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: 'URL Amigable (slug)',
                description: 'Identificador en la URL — se genera automáticamente desde el nombre',
                placeholder: 'nombre-del-comercio',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.editAll]
                },
                typeConfig: {
                    minLength: 2,
                    maxLength: 100,
                    pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$'
                }
            },
            {
                id: 'summary',
                type: FieldTypeEnum.TEXTAREA,
                required: true,
                modes: ['view', 'edit', 'create'],
                label: 'Resumen',
                description:
                    'Descripción breve para tarjetas y resultados de búsqueda (10–300 caracteres)',
                placeholder: 'Una frase atractiva que describa el comercio…',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.editAll]
                },
                typeConfig: {
                    minRows: 2,
                    minLength: 10,
                    maxLength: 300
                }
            },
            {
                id: 'description',
                type: FieldTypeEnum.TEXTAREA,
                required: true,
                modes: ['view', 'edit', 'create'],
                label: 'Descripción',
                description: 'Descripción completa del comercio (20–2000 caracteres)',
                placeholder: 'Describí el comercio en detalle…',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.editAll]
                },
                typeConfig: {
                    minRows: 4,
                    minLength: 20,
                    maxLength: 2000
                }
            },
            {
                id: 'richDescription',
                type: FieldTypeEnum.RICH_TEXT,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: 'Descripción Enriquecida',
                description: 'Descripción con formato avanzado (hasta 5000 caracteres)',
                placeholder: 'Agrega una descripción rica con formato…',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.editOwn]
                },
                typeConfig: {
                    type: 'RICH_TEXT',
                    maxLength: 5000,
                    allowedFeatures: [
                        RichTextFeatureEnum.BOLD,
                        RichTextFeatureEnum.ITALIC,
                        RichTextFeatureEnum.UNDERLINE,
                        RichTextFeatureEnum.LIST,
                        RichTextFeatureEnum.ORDERED_LIST,
                        RichTextFeatureEnum.HEADING,
                        RichTextFeatureEnum.QUOTE
                    ]
                }
            },

            // ------------------------------------------------------------------
            // Relationships
            // ------------------------------------------------------------------
            {
                id: 'destinationId',
                type: FieldTypeEnum.DESTINATION_SELECT,
                required: true,
                modes: ['view', 'edit', 'create'],
                label: 'Destino',
                description: 'Destino al que pertenece este comercio',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.editAll]
                },
                typeConfig: {
                    searchMode: 'client',
                    minCharToSearch: 1,
                    showAvatar: false,
                    clearable: true
                }
            },
            {
                // Required and offered on create (HOS-1385): the admin create schemas
                // require `ownerId` and the create page validates with them, so a form
                // that hides the field cannot be submitted. Mirrors accommodation.
                id: 'ownerId',
                type: FieldTypeEnum.USER_SELECT,
                required: true,
                modes: ['view', 'edit', 'create'],
                label: t('fields.listingOwnerId.label'),
                description: t('fields.listingOwnerId.description'),
                placeholder: t('fields.listingOwnerId.placeholder'),
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.editAll]
                },
                typeConfig: {
                    searchMode: 'server',
                    minCharToSearch: 2,
                    searchDebounce: 300,
                    showAvatar: true,
                    clearable: true,
                    roleFilter: [
                        vertical === 'venue' ? RoleEnum.VENUE_OWNER : RoleEnum.EXPERIENCE_OWNER
                    ],
                    allowShowAll: true
                }
            },

            // ------------------------------------------------------------------
            // Moderation notes (view/edit only). The listing's state is not a
            // form field: it is one `publicationStatus`, written only by the
            // publication transitions (HOS-1641).
            // ------------------------------------------------------------------
            {
                id: 'moderationNotes',
                type: FieldTypeEnum.TEXTAREA,
                required: false,
                modes: ['view', 'edit'],
                label: 'Notas de Moderación',
                description: 'Comentarios del proceso de moderación (solo admin)',
                placeholder: 'Agregar notas sobre la moderación…',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.moderateReview]
                },
                typeConfig: {
                    minRows: 2,
                    maxLength: 1000
                }
            },
            {
                id: 'rejectionReason',
                type: FieldTypeEnum.TEXTAREA,
                required: false,
                modes: ['view', 'edit'],
                label: 'Motivo de Rechazo',
                description: 'Razón del rechazo (si aplica)',
                placeholder: 'Especificar el motivo…',
                permissions: {
                    view: [permissions.view],
                    edit: [permissions.moderateReview]
                },
                typeConfig: {
                    minRows: 2,
                    maxLength: 500
                }
            }
        ]
    };
}
