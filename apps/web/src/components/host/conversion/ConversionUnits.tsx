/**
 * @file ConversionUnits.tsx
 * @description The units the proposal creates, inside the group each one falls in (HOS-55, docs/06
 * section 5). It is always told, whatever the plan covers: a unit takes the price, the guests and
 * the photos of its group, and the owner has to see which ones do.
 */

import type { ConversionPreviewResponse } from '@repo/schemas';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import {
    type ConversionCoverage,
    type HiddenByDraft,
    resolveConversionCoverage
} from '@/lib/units/conversion-plan';
import styles from './Conversion.module.css';
import { formatAmount, CONVERSION_ROOT as ROOT } from './conversion-texts';

/** Why a unit is stored, by what the plan covers. With two causes at once it names none. */
const STORED_KEY: Readonly<Record<ConversionCoverage, string>> = {
    REQUIRED: 'needsPlan',
    PARTIAL: 'overPlan',
    HELD: 'held',
    PARTIAL_HELD: 'stored',
    COVERED: 'stored',
    DRAFT_ONLY: 'stored'
};

/** How a unit is left, and why when the API says it. */
function statusKey({
    unit: { id, groupId, status },
    preview,
    hidden
}: {
    readonly unit: ConversionPreviewResponse['plan']['units'][number];
    readonly preview: ConversionPreviewResponse;
    readonly hidden: HiddenByDraft | null;
}): string {
    if (status === 'PUBLISHED') return 'published';
    if (status === 'STORED' || preview.plan.storedUnitIds.includes(id)) {
        return STORED_KEY[resolveConversionCoverage({ plan: preview.plan })];
    }
    if (hidden) return 'draftListing';
    const isIncomplete = preview.notices.some(
        (notice) => notice.code === 'GROUP_INCOMPLETE' && notice.groupId === groupId
    );
    return isIncomplete ? 'draftIncomplete' : 'draft';
}

/**
 * The groups of the listing that stays, with their units.
 *
 * @param props - The preview, what guests stop seeing and the locale
 */
export function ConversionUnits({
    preview,
    hidden,
    locale
}: {
    readonly preview: ConversionPreviewResponse;
    readonly hidden: HiddenByDraft | null;
    readonly locale: SupportedLocale;
}) {
    const { t } = createTranslations(locale);
    const root = `${ROOT}.stays`;
    const { groups } = preview.stays;
    if (groups.length === 0) return <p className={styles.text}>{t(`${root}.noUnits`)}</p>;
    return (
        <ul className={styles.groups}>
            {groups.map(({ id, name, unitCount, capacity, priceMinor, currency }) => {
                const units = preview.plan.units.filter(({ groupId }) => groupId === id);
                const existing = unitCount - units.length;
                const isShared = unitCount > 1;
                return (
                    <li
                        key={id}
                        className={styles.group}
                    >
                        <span className={styles.strong}>{name || t(`${root}.empty`)}</span>
                        <span>{t(`${root}.quantity`, undefined, { count: unitCount })}</span>
                        {units.length > 0 ? (
                            <ul className={styles.units}>
                                {units.map((unit) => (
                                    <li key={unit.id}>
                                        <strong>{unit.name}</strong>
                                        {': '}
                                        {t(`${root}.unit.${statusKey({ unit, preview, hidden })}`)}
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                        {existing > 0 ? (
                            <span>{t(`${root}.existing`, undefined, { count: existing })}</span>
                        ) : null}
                        <span>
                            {capacity === null
                                ? t(`${root}.noCapacity`)
                                : t(`${root}.capacity`, undefined, { count: capacity })}
                        </span>
                        <span>
                            {priceMinor === null
                                ? t(`${root}.noPrice`)
                                : t(`${root}.${isShared ? 'priceEach' : 'price'}`, undefined, {
                                      price: formatAmount({
                                          amount: priceMinor / 100,
                                          currency,
                                          locale
                                      })
                                  })}
                        </span>
                        {isShared && units.length > 0 ? <span>{t(`${root}.shared`)}</span> : null}
                    </li>
                );
            })}
        </ul>
    );
}
