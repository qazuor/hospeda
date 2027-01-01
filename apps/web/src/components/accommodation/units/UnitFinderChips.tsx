/**
 * @file UnitFinderChips.tsx
 * @description A labelled set of filters of the unit finder (HOS-55). Removing one leaves it in its
 * place, so the focus does not move and it can be set again.
 */

import type { Ref } from 'react';
import styles from './UnitFinder.module.css';

/** One filter that is on or off. */
export interface UnitFinderChip {
    readonly id: string;
    readonly label: string;
    readonly isOn: boolean;
    readonly toggle: () => void;
}

/** Props of {@link UnitFinderChips}. */
export interface UnitFinderChipsProps {
    /** Id of the label, unique in the page. */
    readonly labelId: string;
    readonly label: string;
    readonly chips: readonly UnitFinderChip[];
    /** Draws a cross on the ones that are on, to show that they can be taken off. */
    readonly hasRemoveMark?: boolean;
    readonly ref?: Ref<HTMLFieldSetElement>;
}

/**
 * The set, or nothing when it has no filters.
 *
 * @param props - See {@link UnitFinderChipsProps}.
 */
export function UnitFinderChips({
    labelId,
    label,
    chips,
    hasRemoveMark = false,
    ref
}: UnitFinderChipsProps) {
    if (chips.length === 0) return null;
    return (
        <fieldset
            ref={ref}
            tabIndex={-1}
            className={styles.row}
            aria-labelledby={labelId}
        >
            <span
                id={labelId}
                className={styles.label}
            >
                {label}
            </span>
            <div className={styles.chips}>
                {chips.map(({ id, label: name, isOn, toggle }) => (
                    <button
                        key={id}
                        type="button"
                        className={styles.chip}
                        aria-pressed={isOn}
                        onClick={toggle}
                    >
                        {name}
                        {hasRemoveMark && isOn && <span aria-hidden="true"> ×</span>}
                    </button>
                ))}
            </div>
        </fieldset>
    );
}
