/**
 * @file UnitCombinations.tsx
 * @description The ways to lodge a party in several units of a complex or hotel (HOS-55), best
 * first, each with its total and its own «Consultar».
 */

import { Fragment } from 'react';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import type { UnitFinderGroup, UnitFinderOption } from '@/lib/units/unit-finder-model';
import { UnitConsultLink } from './UnitConsultLink';
import styles from './UnitFinder.module.css';

const ROOT = 'accommodations.units.finder';

/** Holds the place of a name in a translated text, to mark its language apart. */
const NAME_MARK = '\u0001';

/** Props of {@link UnitCombinations}. */
export interface UnitCombinationsProps {
    readonly title: string;
    readonly options: readonly UnitFinderOption[];
    readonly groups: readonly UnitFinderGroup[];
    readonly money: Intl.NumberFormat;
    /** `false` when the dates could not be checked: then it says what fits, not that there is room. */
    readonly isRoomKnown: boolean;
    readonly guests: number;
    readonly panelId: string;
    readonly locale: SupportedLocale;
}

/** One group of an option, split around its name: "2 " + "Cabaña Coral", "5 camas en " + "Dormi". */
interface OptionPart {
    readonly group: UnitFinderGroup;
    readonly before: string;
    readonly after: string;
}

/**
 * The box with up to three combinations.
 *
 * @param props - See {@link UnitCombinationsProps}.
 */
export function UnitCombinations({
    title,
    options,
    groups,
    money,
    isRoomKnown,
    guests,
    panelId,
    locale
}: UnitCombinationsProps) {
    const { t, tPlural } = createTranslations(locale);

    const describeParts = ({ items }: UnitFinderOption): readonly OptionPart[] =>
        items.flatMap(({ groupId, count }) => {
            const group = groups.find(({ id }) => id === groupId);
            if (!group) return [];
            const text =
                group.saleMode === 'BED'
                    ? tPlural(`${ROOT}.bedsIn`, count, { name: NAME_MARK })
                    : `${count} ${NAME_MARK}`;
            const [before = '', after = ''] = text.split(NAME_MARK);
            return [{ group, before, after }];
        });

    const describePlaces = ({ places, isCheapest }: UnitFinderOption): string => {
        const key = isRoomKnown
            ? places === guests
                ? 'exactPlaces'
                : 'morePlaces'
            : 'capacityOnly';
        const text = t(`${ROOT}.${key}`, undefined, { count: places });
        return isCheapest ? t(`${ROOT}.cheapest`, undefined, { places: text }) : text;
    };

    return (
        <div className={styles.box}>
            <h3 className={styles.subtitle}>{title}</h3>
            <ul className={styles.options}>
                {options.map((option) => {
                    const parts = describeParts(option);
                    const name = parts
                        .map(({ group, before, after }) => `${before}${group.name}${after}`)
                        .join(' + ');
                    return (
                        <li
                            key={option.items.map((item) => item.groupId + item.count).join()}
                            className={styles.option}
                            data-unit-combination
                        >
                            <div className={styles.optionText}>
                                <p className={styles.optionName}>
                                    {parts.map(({ group, before, after }, index) => (
                                        <Fragment key={group.id}>
                                            {index > 0 && ' + '}
                                            {before}
                                            <span lang={group.nameLang}>{group.name}</span>
                                            {after}
                                        </Fragment>
                                    ))}
                                </p>
                                <p className={styles.note}>{describePlaces(option)}</p>
                            </div>
                            {option.totalMinor !== null && (
                                <p className={styles.total}>
                                    <span className={styles.amount}>
                                        {money.format(option.totalMinor / 100)}
                                    </span>{' '}
                                    <span className={styles.note}>{t(`${ROOT}.total`)}</span>
                                </p>
                            )}
                            <UnitConsultLink
                                label={t('accommodations.detail.listingContact.bar.inquire')}
                                ariaLabel={t('accommodations.units.card.consultAbout', undefined, {
                                    name
                                })}
                                panelId={panelId}
                                guests={guests}
                                items={option.items}
                            />
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
