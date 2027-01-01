/**
 * @file UnitGuestStepper.tsx
 * @description "¿Cuántos son?" of the unit finder (HOS-55): two buttons around a number that the
 * keyboard also changes.
 */

import type { KeyboardEvent, Ref } from 'react';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './UnitFinder.module.css';

const ROOT = 'accommodations.units.finder';

/** How far Page Up and Page Down go. */
const PAGE_STEP = 5;

/** Props of {@link UnitGuestStepper}. */
export interface UnitGuestStepperProps {
    /** 0 when the visitor did not say. A search can bring more than `maxGuests`. */
    readonly guests: number;
    /** The last number the visitor can reach from here. */
    readonly maxGuests: number;
    readonly onChange: (guests: number) => void;
    /** The number, which takes the focus. */
    readonly ref?: Ref<HTMLDivElement>;
    readonly locale: SupportedLocale;
}

/**
 * The stepper.
 *
 * @param props - See {@link UnitGuestStepperProps}.
 */
export function UnitGuestStepper({
    guests,
    maxGuests,
    onChange,
    ref,
    locale
}: UnitGuestStepperProps) {
    const { t, tPlural } = createTranslations(locale);
    const valueText = guests > 0 ? tPlural(`${ROOT}.guests`, guests) : t(`${ROOT}.guestsUnset`);

    const change = (value: number): void => {
        // Asking for more never lowers a number that came from a search above the limit.
        const limit = value > guests ? Math.max(maxGuests, guests) : maxGuests;
        onChange(Math.min(Math.max(value, 0), limit));
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
        const next: Readonly<Record<string, number>> = {
            ArrowUp: guests + 1,
            ArrowDown: guests - 1,
            PageUp: guests + PAGE_STEP,
            PageDown: guests - PAGE_STEP,
            Home: 0,
            End: Math.max(maxGuests, guests)
        };
        const value = next[event.key];
        if (value === undefined) return;
        event.preventDefault();
        if (value !== guests) change(value);
    };

    return (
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
                    onClick={() => change(guests - 1)}
                >
                    <span aria-hidden="true">−</span>
                </button>
                <div
                    ref={ref}
                    role="spinbutton"
                    tabIndex={0}
                    className={styles.value}
                    aria-labelledby="unit-finder-guests"
                    aria-valuemin={0}
                    aria-valuemax={Math.max(maxGuests, guests)}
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
                    aria-disabled={guests >= maxGuests}
                    onClick={() => change(guests + 1)}
                >
                    <span aria-hidden="true">+</span>
                </button>
            </div>
        </div>
    );
}
