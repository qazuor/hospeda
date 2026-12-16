import type { PluralTranslationFn, TranslationFn } from '@/lib/i18n';
import {
    type CompareVertical,
    compareKey,
    DEFAULT_COMPARE_VERTICAL
} from '@/store/compare-verticals';

/** Describe the catalog comparison benefit without guessing a missing capacity. */
export function comparisonBenefit({
    t,
    tPlural,
    planName,
    planCapacity,
    vertical = DEFAULT_COMPARE_VERTICAL
}: {
    readonly t: TranslationFn;
    readonly tPlural: PluralTranslationFn;
    readonly planName?: string | null;
    readonly planCapacity?: number;
    /** Vertical whose copy is used (HOS-3128); defaults to accommodation. */
    readonly vertical?: CompareVertical;
}): string {
    const k = (key: string): string => compareKey({ vertical, key });
    return planName && planCapacity && Number.isSafeInteger(planCapacity) && planCapacity > 0
        ? tPlural(k('gate.benefit'), planCapacity, {
              plan: planName
          })
        : t(k('gate.upsellMessage'));
}
