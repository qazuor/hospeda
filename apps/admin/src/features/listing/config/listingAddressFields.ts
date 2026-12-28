/**
 * @file listingAddressFields.ts
 * @description The postal-address and map fields shared by the venue location
 * section and the experience meeting-point section (HOS-2189, HOS-806).
 */

import type { useTranslations } from '@repo/i18n';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { ConsolidatedFieldConfig } from '@/features/accommodations/types/consolidated-config.types';

type Translate = ReturnType<typeof useTranslations>['t'];
type FieldPermissions = ConsolidatedFieldConfig['permissions'];

/** The address members, with the bounds of `@repo/schemas` `PostalAddressSchema`. */
const ADDRESS_MEMBERS = [
    { key: 'street', minLength: 2, maxLength: 50 },
    { key: 'number', minLength: 1, maxLength: 10 },
    { key: 'floor', minLength: 1, maxLength: 10 },
    { key: 'apartment', minLength: 1, maxLength: 10 }
] as const;

/**
 * Builds the four `location.*` text fields.
 *
 * @param input.t - Translation function.
 * @param input.permissions - View and edit permissions of the vertical.
 * @returns `{ fields }` in display order.
 */
export function createListingAddressFields({
    t,
    permissions
}: {
    readonly t: Translate;
    readonly permissions: FieldPermissions;
}): { readonly fields: ConsolidatedFieldConfig[] } {
    return {
        fields: ADDRESS_MEMBERS.map(({ key, minLength, maxLength }) => ({
            id: `location.${key}`,
            type: FieldTypeEnum.TEXT,
            required: false,
            modes: ['view', 'edit', 'create'],
            label: t(`admin-entities.fields.listingAddress.${key}.label`),
            description: t(`admin-entities.fields.listingAddress.${key}.description`),
            placeholder: t(`admin-entities.fields.listingAddress.${key}.placeholder`),
            permissions,
            typeConfig: { minLength, maxLength }
        }))
    };
}
