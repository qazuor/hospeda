/**
 * useLocalizedLabel — returns the text of a navigation label.
 *
 * The panel is Spanish only, so the active locale plays no part.
 *
 * @module use-localized-label
 * @see apps/admin/src/config/ia/primitives.ts — `resolveLabel`
 */

import { type I18nLabel, resolveLabel } from '@/config/ia/schema';

/**
 * Returns the display string of an {@link I18nLabel}.
 *
 * @param label - The label from the validated IA config, as a string or as the old
 *   `{ es, en, pt }` object.
 * @returns The Spanish text.
 *
 * @example
 * ```ts
 * const label = useLocalizedLabel('Catálogo'); // 'Catálogo'
 * ```
 */
export function useLocalizedLabel(label: I18nLabel): string {
    return resolveLabel({ label });
}
