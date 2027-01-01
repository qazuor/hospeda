/**
 * @file UnitFinder.client.tsx
 * @description "¿Cuántos son?" and "Que tenga" on the public page of a complex or hotel (HOS-55).
 * It draws no card: it shows, sorts and hides the ones the server sent, and suggests combinations
 * when no single unit is enough. If it never runs, or it fails, every card stays on show.
 */

import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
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
import { UnitCombinations } from './UnitCombinations';
import { UnitConsultLink } from './UnitConsultLink';
import styles from './UnitFinder.module.css';

const ROOT = 'accommodations.units.finder';

/** How long the visitor has to stop before the result is announced. */
const ANNOUNCE_DELAY_MS = 600;

/** How far Page Up and Page Down go. */
const PAGE_STEP = 5;

/** Props of {@link UnitFinder}. */
export interface UnitFinderProps {
    readonly data: UnitFinderData;
    /** Contact panel that «Consultar» opens. */
    readonly panelId: string;
    readonly locale: SupportedLocale;
}

/** Repeats a text once it has been still for a moment, so quick taps are announced once. */
function useSettledText(text: string): string {
    const [settled, setSettled] = useState('');
    const initial = useRef<string | null>(text);
    useEffect(() => {
        // Nobody asked for anything yet: opening the page announces nothing.
        if (initial.current === text) return;
        initial.current = null;
        const timer = setTimeout(() => setSettled(text), ANNOUNCE_DELAY_MS);
        return () => clearTimeout(timer);
    }, [text]);
    return settled;
}

/**
 * The finder.
 *
 * @param props - See {@link UnitFinderProps}.
 */
export function UnitFinder({ data, panelId, locale }: UnitFinderProps) {
    const { t, tPlural } = createTranslations(locale);
    const { groups, noun, hasDorms, hasWholeUnits } = data;
    const [guests, setGuests] = useState(0);
    const [amenityIds, setAmenityIds] = useState<readonly string[]>([]);
    const rootRef = useRef<HTMLDivElement>(null);
    const amenitiesRef = useRef<HTMLFieldSetElement>(null);
    const itemsRef = useRef<UnitCardItems>(new Map());

    const maxGuests = getMaxSelectableGuests({ groups });
    const result = useMemo(
        () => resolveUnitFinder({ groups, guests: guests || null, amenityIds }),
        [groups, guests, amenityIds]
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
        arrangeUnitCards({ items: itemsRef.current, shownIds: result.cardIds });
    }, [result]);

    const guestsText = tPlural(`${ROOT}.guests`, guests);
    const valueText = guests > 0 ? guestsText : t(`${ROOT}.guestsUnset`);
    const message = describeResult(result);
    const announcement = useSettledText(
        result.kind === 'combine'
            ? `${message}: ${tPlural(`${ROOT}.options`, result.options.length)}.`
            : message
    );

    /** "3 cabañas". Beds and rooms are never added up: with dorms it counts the cards. */
    function describeShown(cardIds: readonly string[]): string {
        if (hasDorms) return tPlural(`${ROOT}.options`, cardIds.length);
        const count = groups
            .filter(({ id }) => cardIds.includes(id))
            .reduce((total, { available }) => total + available, 0);
        return `${count} ${count === 1 ? noun.singular : noun.plural}`;
    }

    function describeResult(current: UnitFinderResult): string {
        switch (current.kind) {
            case 'all':
                return t(`${ROOT}.all`);
            case 'fit': {
                const units = describeShown(current.cardIds);
                return guests > 0
                    ? t('accommodations.units.forGuests', undefined, {
                          units,
                          capacity: guestsText
                      })
                    : t(`${ROOT}.withAmenities`, undefined, { units });
            }
            case 'combine': {
                const nouns = hasDorms
                    ? hasWholeUnits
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
        }
    }

    const changeGuests = (value: number): void =>
        setGuests(Math.min(Math.max(value, 0), maxGuests));

    const handleKeyDown = (event: KeyboardEvent): void => {
        const next: Readonly<Record<string, number>> = {
            ArrowUp: guests + 1,
            ArrowDown: guests - 1,
            PageUp: guests + PAGE_STEP,
            PageDown: guests - PAGE_STEP,
            Home: 0,
            End: maxGuests
        };
        const value = next[event.key];
        if (value === undefined) return;
        event.preventDefault();
        changeGuests(value);
    };

    const toggleAmenity = (id: string): void =>
        setAmenityIds((current) =>
            current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
        );

    const clearFilters = (): void => {
        setAmenityIds([]);
        // The button is about to disappear: the focus stays next to what it changed.
        amenitiesRef.current?.focus();
    };

    return (
        <div
            ref={rootRef}
            className={styles.finder}
            data-unit-finder
            // The «Consultar» of a card reads it from here.
            data-unit-guests={guests || undefined}
        >
            {maxGuests > 0 && (
                <div className={styles.row}>
                    <span
                        id="unit-finder-guests"
                        className={styles.label}
                    >
                        {t(`${ROOT}.guestsLabel`)}
                    </span>
                    <div className={styles.stepper}>
                        <button
                            type="button"
                            className={styles.step}
                            aria-label={t(`${ROOT}.removeGuest`)}
                            aria-disabled={guests === 0}
                            onClick={() => changeGuests(guests - 1)}
                        >
                            <span aria-hidden="true">−</span>
                        </button>
                        <div
                            role="spinbutton"
                            tabIndex={0}
                            className={styles.value}
                            aria-labelledby="unit-finder-guests"
                            aria-valuemin={0}
                            aria-valuemax={maxGuests}
                            aria-valuenow={guests}
                            aria-valuetext={valueText}
                            onKeyDown={handleKeyDown}
                        >
                            {valueText}
                        </div>
                        <button
                            type="button"
                            className={styles.step}
                            aria-label={t(`${ROOT}.addGuest`)}
                            aria-disabled={guests === maxGuests}
                            onClick={() => changeGuests(guests + 1)}
                        >
                            <span aria-hidden="true">+</span>
                        </button>
                    </div>
                </div>
            )}
            {data.amenities.length > 0 && (
                <fieldset
                    ref={amenitiesRef}
                    tabIndex={-1}
                    className={styles.row}
                    aria-labelledby="unit-finder-amenities"
                >
                    <span
                        id="unit-finder-amenities"
                        className={styles.label}
                    >
                        {t(`${ROOT}.amenitiesLabel`)}
                    </span>
                    <div className={styles.chips}>
                        {data.amenities.map(({ id, label }) => (
                            <button
                                key={id}
                                type="button"
                                className={styles.chip}
                                aria-pressed={amenityIds.includes(id)}
                                onClick={() => toggleAmenity(id)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </fieldset>
            )}
            <p
                className="sr-only"
                aria-live="polite"
                data-unit-finder-status
            >
                {announcement}
            </p>
            {result.kind === 'fit' && (
                <p
                    className={styles.result}
                    aria-hidden="true"
                >
                    {message}
                </p>
            )}
            {(result.kind === 'max' || result.kind === 'noMatch' || result.kind === 'noRoom') && (
                <div
                    className={styles.box}
                    data-unit-finder-message
                >
                    <p className={styles.result}>{message}</p>
                    {result.kind === 'max' ? (
                        <UnitConsultLink
                            label={t(`${ROOT}.consultAnyway`)}
                            panelId={panelId}
                            guests={guests}
                            items={[]}
                        />
                    ) : (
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
                        currency={data.currency}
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
