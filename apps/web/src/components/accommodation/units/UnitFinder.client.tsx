/**
 * @file UnitFinder.client.tsx
 * @description "¿Cuántos son?" and "Que tenga" on the public page of a complex or hotel (HOS-55).
 * It draws no card: it shows, sorts and hides the ones the server sent, and suggests combinations
 * when no single unit is enough. If it never runs, or it fails, every card stays on show.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PENDING_FINDER } from '@/lib/units/page-unit-search';
import { QUICK_AMENITIES, UNIT_LIMITS, type UnitLimit } from '@/lib/units/search-carryover';
import {
    arrangeUnitCards,
    readUnitCardItems,
    type UnitCardItems
} from '@/lib/units/unit-finder-cards';
import type { UnitFinderData } from '@/lib/units/unit-finder-data';
import {
    getMaxSelectableGuests,
    resolveUnitFinder,
    type UnitFinderResult
} from '@/lib/units/unit-finder-model';
import { createFinderMoneyFormat, describeStay } from '@/lib/units/unit-finder-text';
import { useUnitAvailability } from '@/lib/units/use-unit-availability';
import { useUnitFinderFilters } from '@/lib/units/use-unit-finder-filters';
import { UnitCombinations } from './UnitCombinations';
import { UnitConsultLink } from './UnitConsultLink';
import styles from './UnitFinder.module.css';
import { type UnitFinderChip, UnitFinderChips } from './UnitFinderChips';
import { UnitGuestStepper } from './UnitGuestStepper';

const ROOT = 'accommodations.units.finder';

/** How long the visitor has to stop before the result is announced. */
const ANNOUNCE_DELAY_MS = 600;

/** The result, or the wait for what is free on the dates: nothing is said about room until then. */
type UnitFinderView =
    | UnitFinderResult
    | { readonly kind: 'checking'; readonly cardIds: readonly string[] };

/** The label of each limit, as the search names it. */
const LIMIT_LABELS: Readonly<Record<UnitLimit, string>> = {
    minPrice: 'aiSearch.chips.minPrice',
    maxPrice: 'aiSearch.chips.maxPrice',
    maxGuests: 'aiSearch.chips.maxGuests',
    minBedrooms: 'aiSearch.chips.minBedrooms',
    maxBedrooms: 'aiSearch.chips.maxBedrooms',
    minBathrooms: 'aiSearch.chips.minBathrooms',
    maxBathrooms: 'aiSearch.chips.maxBathrooms'
};

/** Props of {@link UnitFinder}. */
export interface UnitFinderProps {
    readonly data: UnitFinderData;
    /** Contact panel that «Consultar» opens. */
    readonly panelId: string;
    readonly locale: SupportedLocale;
}

/**
 * Repeats the result once it has been still for a moment, so quick taps are announced once. A new
 * result counts even when it reads the same: `id` tells them apart.
 */
function useSettledResult({
    result,
    text
}: {
    readonly result: UnitFinderView;
    readonly text: string;
}): { readonly id: number; readonly text: string } {
    const [settled, setSettled] = useState({ id: 0, text: '' });
    const initial = useRef<UnitFinderView | null>(result);
    useEffect(() => {
        // Nobody asked for anything yet: opening the page announces nothing.
        if (initial.current === result) return;
        initial.current = null;
        const timer = setTimeout(
            () => setSettled(({ id }) => ({ id: id + 1, text })),
            ANNOUNCE_DELAY_MS
        );
        return () => clearTimeout(timer);
    }, [result, text]);
    return settled;
}

/**
 * The finder.
 *
 * @param props - See {@link UnitFinderProps}.
 */
export function UnitFinder({ data, panelId, locale }: UnitFinderProps) {
    const { t, tPlural } = createTranslations(locale);
    const { groups, noun, hasDorms } = data;
    const { filters, searched, isReady, changeFilters } = useUnitFinderFilters({ data });
    const { guests, amenityIds, limits, stay } = filters;
    const availability = useUnitAvailability({ accommodationId: data.accommodationId, stay });
    const freeCounts = availability.status === 'ready' ? availability.freeCounts : undefined;
    const isChecking = availability.status === 'loading';
    const hasFilters = amenityIds.length > 0 || Object.keys(limits).length > 0;
    const rootRef = useRef<HTMLDivElement>(null);
    const guestsRef = useRef<HTMLDivElement>(null);
    const amenitiesRef = useRef<HTMLFieldSetElement>(null);
    const searchedRef = useRef<HTMLFieldSetElement>(null);
    const itemsRef = useRef<UnitCardItems>(new Map());

    const maxGuests = getMaxSelectableGuests({ groups });
    const result = useMemo<UnitFinderView>(
        () =>
            isChecking
                ? { kind: 'checking', cardIds: groups.map(({ id }) => id) }
                : resolveUnitFinder({
                      groups,
                      guests: guests || null,
                      amenityIds,
                      limits,
                      freeCounts
                  }),
        [groups, guests, amenityIds, limits, freeCounts, isChecking]
    );

    useEffect(() => {
        const section = rootRef.current?.closest('section');
        if (!section) return;
        const items = readUnitCardItems({ section });
        itemsRef.current = items;
        // Also runs when React drops the finder after an error: no card stays hidden.
        return () => arrangeUnitCards({ items });
    }, []);
    useEffect(() => {
        arrangeUnitCards({
            items: itemsRef.current,
            shownIds: result.cardIds,
            // They go under «Una por una», which is a heading of the same level as their names.
            areNested: result.kind === 'combine'
        });
    }, [result]);

    const guestsText = tPlural(`${ROOT}.guests`, guests);
    const message = describeResult(result);
    const datesNote =
        availability.status === 'failed'
            ? t(`${ROOT}.dates.failed`)
            : isChecking
              ? t(`${ROOT}.dates.checking`)
              : undefined;
    const announcement = useSettledResult({
        result,
        text: [
            availability.status === 'failed' ? datesNote : undefined,
            result.kind === 'combine'
                ? `${message}: ${tPlural(`${ROOT}.options`, result.options.length)}.`
                : message
        ]
            .filter(Boolean)
            .join(' ')
    });

    /** "3 cabañas". Beds and rooms are never added up: with dorms it counts the cards. */
    function describeShown(cardIds: readonly string[]): string {
        if (hasDorms) return tPlural(`${ROOT}.options`, cardIds.length);
        const count = groups
            .filter(({ id }) => cardIds.includes(id))
            .reduce(
                (total, { id, available }) =>
                    total + (freeCounts ? (freeCounts.get(id) ?? 0) : available),
                0
            );
        return `${count} ${count === 1 ? noun.singular : noun.plural}`;
    }

    function describeResult(current: UnitFinderView): string {
        switch (current.kind) {
            case 'checking':
                return t(`${ROOT}.dates.checking`);
            case 'all':
                return t(`${ROOT}.all`);
            case 'fit': {
                const units = describeShown(current.cardIds);
                return guests > 0
                    ? t('accommodations.units.forGuests', undefined, {
                          units,
                          capacity: guestsText
                      })
                    : t(`${ROOT}.${hasFilters ? 'withAmenities' : 'withDates'}`, undefined, {
                          units
                      });
            }
            case 'combine': {
                const used = new Set(
                    current.options.flatMap(({ items }) => items.map(({ groupId }) => groupId))
                );
                const modes = groups.flatMap(({ id, saleMode }) => (used.has(id) ? saleMode : []));
                const nouns = modes.includes('BED')
                    ? modes.includes('UNIT')
                        ? t(`${ROOT}.combineBedsAndUnits`, undefined, { nouns: noun.plural })
                        : t(`${ROOT}.combineBeds`)
                    : noun.plural;
                return t(`${ROOT}.combineTitle`, undefined, { guests: guestsText, nouns });
            }
            case 'max':
                return tPlural(`${ROOT}.maxPlaces`, current.maxGuests);
            case 'noMatch':
                return t(`${ROOT}.noMatch.${hasDorms ? 'withBeds' : noun.gender}`, undefined, {
                    noun: noun.singular
                });
            case 'noRoom':
                return t(`${ROOT}.noRoom`, undefined, { guests: guestsText });
            case 'noFreeRoom': {
                const party = guests > 0 ? 'guests' : 'plain';
                return t(
                    `${ROOT}.noFreeRoom.${hasFilters ? 'withFilters.' : ''}${party}`,
                    undefined,
                    { count: guests }
                );
            }
        }
    }

    const money = createFinderMoneyFormat({ currency: data.currency, locale });

    const describeLimit = (limit: UnitLimit, value: number): string =>
        limit === 'minPrice' || limit === 'maxPrice'
            ? t(LIMIT_LABELS[limit], undefined, { value: money.format(value) })
            : tPlural(LIMIT_LABELS[limit], value, { value });

    const describeAmenityChip = (id: string, label: string): UnitFinderChip => {
        const isOn = amenityIds.includes(id);
        return {
            id,
            label,
            isOn,
            toggle: () =>
                changeFilters({
                    amenityIds: isOn
                        ? amenityIds.filter((value) => value !== id)
                        : [...amenityIds, id]
                })
        };
    };

    const amenityChips = [
        ...data.amenities,
        ...data.searchAmenities.filter(({ id }) => searched.amenityIds.includes(id))
    ].map(({ id, label }) => describeAmenityChip(id, label));

    const searchedChips: readonly UnitFinderChip[] = [
        ...UNIT_LIMITS.flatMap((limit) => {
            const value = searched.limits[limit];
            if (value === undefined) return [];
            const { [limit]: current, ...others } = limits;
            return {
                id: limit,
                label: describeLimit(limit, value),
                isOn: current !== undefined,
                toggle: () =>
                    changeFilters({
                        limits: current === undefined ? { ...limits, [limit]: value } : others
                    })
            };
        }),
        ...QUICK_AMENITIES.filter((name) => searched.amenityIds.includes(name)).map((name) =>
            describeAmenityChip(name, t(`aiSearch.chips.${name}`))
        )
    ];

    /** The button that was pressed is about to disappear: the focus stays next to what it changed. */
    const focusFirst = (targets: readonly (HTMLElement | null)[]): void =>
        targets.find((target) => target !== null)?.focus({ preventScroll: true });

    const clearFilters = (): void => {
        changeFilters({ amenityIds: [], limits: {} });
        focusFirst([amenitiesRef.current, searchedRef.current, guestsRef.current]);
    };

    const removeDates = (): void => {
        changeFilters({ stay: null });
        focusFirst([guestsRef.current, amenitiesRef.current, searchedRef.current]);
    };

    return (
        <div
            ref={rootRef}
            className={styles.finder}
            data-unit-finder={isReady ? '' : PENDING_FINDER}
            // Every «Consultar» of the page reads it from here.
            data-unit-guests={guests || undefined}
            data-unit-check-in={stay?.checkIn}
            data-unit-check-out={stay?.checkOut}
        >
            {stay && (
                <div
                    className={styles.dates}
                    data-unit-finder-dates
                >
                    <p className={styles.result}>
                        {t(`${ROOT}.dates.title`, undefined, {
                            dates: describeStay({ stay, locale })
                        })}
                    </p>
                    <button
                        type="button"
                        className={styles.clear}
                        onClick={removeDates}
                    >
                        {t(`${ROOT}.dates.remove`)}
                    </button>
                    {datesNote && <p className={styles.note}>{datesNote}</p>}
                </div>
            )}
            {maxGuests > 0 && (
                <UnitGuestStepper
                    guests={guests}
                    maxGuests={maxGuests}
                    onChange={(value) => changeFilters({ guests: value })}
                    ref={guestsRef}
                    locale={locale}
                />
            )}
            <UnitFinderChips
                ref={amenitiesRef}
                labelId="unit-finder-amenities"
                label={t(`${ROOT}.amenitiesLabel`)}
                chips={amenityChips}
            />
            <UnitFinderChips
                ref={searchedRef}
                labelId="unit-finder-searched"
                label={t(`${ROOT}.searchedLabel`)}
                chips={searchedChips}
                hasRemoveMark={true}
            />
            <p
                className="sr-only"
                aria-live="polite"
                data-unit-finder-status
            >
                <span key={announcement.id}>{announcement.text}</span>
            </p>
            {result.kind === 'fit' && (
                <p
                    className={styles.result}
                    aria-hidden="true"
                >
                    {message}
                </p>
            )}
            {(result.kind === 'max' ||
                result.kind === 'noMatch' ||
                result.kind === 'noRoom' ||
                result.kind === 'noFreeRoom') && (
                <div
                    className={styles.box}
                    data-unit-finder-message
                >
                    <p className={styles.result}>{message}</p>
                    {(result.kind === 'max' || result.kind === 'noFreeRoom') && (
                        <UnitConsultLink
                            label={t(`${ROOT}.consultAnyway`)}
                            panelId={panelId}
                            guests={guests}
                            items={[]}
                        />
                    )}
                    {hasFilters && (
                        <button
                            type="button"
                            className={styles.clear}
                            onClick={clearFilters}
                        >
                            {t(`${ROOT}.clearFilters`)}
                        </button>
                    )}
                </div>
            )}
            {result.kind === 'combine' && (
                <>
                    <UnitCombinations
                        title={message}
                        options={result.options}
                        groups={groups}
                        money={money}
                        isRoomKnown={availability.status !== 'failed'}
                        guests={guests}
                        panelId={panelId}
                        locale={locale}
                    />
                    <h3 className={styles.subtitle}>{t(`${ROOT}.oneByOne.${noun.gender}`)}</h3>
                </>
            )}
        </div>
    );
}
