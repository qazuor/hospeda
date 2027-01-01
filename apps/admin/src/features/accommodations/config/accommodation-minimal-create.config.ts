import type { useTranslations } from '@repo/i18n';
import { type AccommodationFamily, PermissionEnum, RoleEnum } from '@repo/schemas';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { SelectOption } from '@/components/entity-form/types/field-config.types';
import type { FamilyAvailability } from '../hooks/useFamilyAvailability';
import type { ConsolidatedEntityConfig } from '../types/consolidated-config.types';
import { getFamilyTypes, UNIT_NOUNS_BY_FAMILY } from '../utils/create-family';
import { getAccommodationFamilyFilterOptions } from './accommodation-family-options';
import { createImportFromUrlSection } from './import-from-url.section';

/**
 * Spec §4.10 (Create mínimo → Edit): the create page MUST NOT show the
 * full consolidated config — that would be the same overwhelming wall of
 * empty fields the redesign is trying to avoid. The host fills only what's
 * needed to persist a listing, then lands in `/edit` where the accordion +
 * quality score guide the rest.
 *
 * The fields here mirror `AccommodationCreateInputSchema` in
 * `@repo/schemas` — the same schema the admin create route validates
 * (`apps/api/src/routes/accommodation/admin/create.ts`):
 *
 * | Field          | Schema rule                | Audience |
 * | -------------- | -------------------------- | -------- |
 * | name           | string 3-100 (required)    | host + staff |
 * | summary        | string 10-300 (required)   | host + staff |
 * | description    | string 30-2000 (required)  | host + staff |
 * | type           | AccommodationTypeEnum      | host + staff |
 * | destinationId  | uuid (async select)        | host + staff |
 * | ownerId        | uuid (async select)        | staff only |
 * | family         | AccommodationFamily        | staff only |
 * | unitNoun       | UnitNoun, with units only  | staff only |
 *
 * The HOST does not see Propietario because their own id is the implicit
 * owner — the backend resolves it from the session. Staff creating on
 * behalf of a host MUST select the owner explicitly, otherwise the draft
 * is attributed to the staff member instead of the host they meant to set
 * up.
 *
 * The category (HOS-55) depends on the owner: a complex or hotel is offered only
 * once the owner is known to have them on. A common listing sends neither the
 * category nor the word (`toFamilyPayload`), so its body is the one of always.
 */
export const createAccommodationMinimalCreateConfig = (
    t: ReturnType<typeof useTranslations>['t'],
    accommodationTypeOptions: SelectOption[],
    {
        includeOwner,
        family = 'SINGLE',
        availability = 'noOwner'
    }: {
        /**
         * Whether to render the Propietario (ownerId) field. Pass `true`
         * for staff/admin so they can create on behalf of a host; pass
         * `false` for HOST users — their id will be assigned by the
         * backend from the session.
         */
        readonly includeOwner: boolean;
        /** The category chosen so far: it decides the classes and the words. */
        readonly family?: AccommodationFamily;
        /** Whether the chosen owner can have a complex or hotel. */
        readonly availability?: FamilyAvailability;
    }
): ConsolidatedEntityConfig => {
    const accommodationName = t('admin-entities.entities.accommodation.singular');
    const isAvailable = availability === 'available';
    const types = getFamilyTypes({ family, isAvailable });
    const nouns = UNIT_NOUNS_BY_FAMILY[family];

    return {
        sections: [
            {
                id: 'minimal-create',
                title: 'Datos principales',
                description:
                    'Con estos datos se crea el alojamiento. El resto lo completás después.',
                layout: LayoutTypeEnum.GRID,
                modes: ['create'],
                permissions: {
                    view: [PermissionEnum.ACCOMMODATION_CREATE],
                    edit: [PermissionEnum.ACCOMMODATION_CREATE]
                },
                fields: [
                    {
                        id: 'name',
                        type: FieldTypeEnum.TEXT,
                        required: true,
                        modes: ['create'],
                        label: t('fields.accommodation.name.label'),
                        placeholder: t('fields.accommodation.name.placeholder')
                    },
                    {
                        id: 'summary',
                        type: FieldTypeEnum.TEXTAREA,
                        required: true,
                        modes: ['create'],
                        label: 'Resumen',
                        placeholder: 'Una frase atractiva (10-300 caracteres).'
                    },
                    {
                        id: 'description',
                        type: FieldTypeEnum.TEXTAREA,
                        required: true,
                        modes: ['create'],
                        label: 'Descripción',
                        placeholder: 'Contale qué ofrece el alojamiento (30-2000 caracteres).'
                    },
                    {
                        id: 'type',
                        type: FieldTypeEnum.SELECT,
                        required: true,
                        modes: ['create'],
                        label: t('fields.accommodation.type.label'),
                        placeholder: t('fields.accommodation.type.placeholder'),
                        typeConfig: {
                            options: types
                                ? accommodationTypeOptions.filter(({ value }) =>
                                      types.some((type) => type === value)
                                  )
                                : accommodationTypeOptions
                        }
                    },
                    {
                        id: 'destinationId',
                        type: FieldTypeEnum.DESTINATION_SELECT,
                        required: true,
                        modes: ['create'],
                        label: t('fields.accommodation.destinationId.label'),
                        placeholder: t('fields.accommodation.destinationId.placeholder'),
                        typeConfig: {
                            searchMode: 'server',
                            minCharToSearch: 1,
                            showAvatar: false,
                            clearable: true
                        }
                    },
                    ...(includeOwner
                        ? [
                              {
                                  id: 'ownerId',
                                  type: FieldTypeEnum.USER_SELECT,
                                  required: true,
                                  modes: ['create' as const],
                                  label: t('fields.accommodation.ownerId.label'),
                                  placeholder: t('fields.accommodation.ownerId.placeholder'),
                                  typeConfig: {
                                      roleFilter: [RoleEnum.HOST],
                                      allowShowAll: true,
                                      searchMode: 'server' as const,
                                      minCharToSearch: 2,
                                      showAvatar: true,
                                      clearable: false
                                  }
                              },
                              {
                                  id: 'family',
                                  type: FieldTypeEnum.SELECT,
                                  required: true,
                                  modes: ['create' as const],
                                  defaultValue: 'SINGLE',
                                  label: t('admin-pages.accommodations.family.label'),
                                  description: t(
                                      `admin-pages.accommodations.family.availability.${availability}`
                                  ),
                                  typeConfig: {
                                      options: getAccommodationFamilyFilterOptions()
                                          .filter(({ value }) => isAvailable || value === 'SINGLE')
                                          .map(({ value, labelKey }) => ({
                                              value,
                                              label: t(labelKey)
                                          }))
                                  }
                              },
                              ...(nouns.length > 0
                                  ? [
                                        {
                                            id: 'unitNoun',
                                            type: FieldTypeEnum.SELECT,
                                            required: true,
                                            modes: ['create' as const],
                                            label: t('admin-pages.accommodations.family.noun'),
                                            description: t(
                                                'admin-pages.accommodations.family.nounReadOnly'
                                            ),
                                            placeholder: t(
                                                'admin-pages.accommodations.family.nounPlaceholder'
                                            ),
                                            typeConfig: {
                                                options: nouns.map((noun) => ({
                                                    value: noun,
                                                    label: t(
                                                        `accommodation-units.unit_noun.${noun}.plural`
                                                    )
                                                }))
                                            }
                                        }
                                    ]
                                  : [])
                          ]
                        : [])
                ]
            },
            createImportFromUrlSection(t)
        ],
        metadata: {
            title: accommodationName,
            description: t('admin-entities.entities.accommodation.description'),
            entityName: accommodationName,
            entityNamePlural: t('admin-entities.entities.accommodation.plural')
        }
    };
};
