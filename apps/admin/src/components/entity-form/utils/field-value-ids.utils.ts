/**
 * @file field-value-ids.utils.ts
 * @description The form value ids a field writes, which is its own id unless a
 * COORDINATES field maps its point to two number values (HOS-806).
 */

import type { CoordinatesFieldConfig } from '../types/field-config.types';

/**
 * Lists the form value ids of a field, for change detection on save.
 *
 * @param input.field - A field config.
 * @returns `{ ids }`: the mapped `lat` and `long` ids, or the field id.
 */
export function getFieldValueIds({
    field
}: {
    readonly field: { readonly id: string; readonly typeConfig?: unknown };
}): { readonly ids: readonly string[] } {
    const mapping = (field.typeConfig as CoordinatesFieldConfig | undefined)?.valueMapping;
    return { ids: mapping ? [mapping.lat, mapping.long] : [field.id] };
}
