/**
 * TimeSelect24 — a 24-hour time picker of the Mi Cuenta kit (HOS-2920).
 *
 * A native `<input type="time">` draws itself from the BROWSER's and the OS's
 * locale, not from the page's `lang`, so an owner on an en-US browser sees
 * `09:00 AM` in a product used with 24 h clocks. A `<select>` of `HH:mm`
 * options always reads 24 h, keeps native mobile pickers and keyboard
 * behaviour, and lets a closing time offer `24:00` (end of day, HOS-2914), which
 * a native time input cannot express.
 *
 * Steps are {@link TIME_SELECT_STEP_MINUTES} minutes. A value that is not on
 * the grid (older data, or an API write) is kept as an extra option, so
 * opening the editor never silently rewrites it.
 *
 * @module components/account/ui/TimeSelect24
 */

import { Select, type SelectProps } from './Select';

/** Minutes between two options. */
export const TIME_SELECT_STEP_MINUTES = 15;

/** The `HH:mm` value meaning "end of the day"; valid only for a closing time. */
export const END_OF_DAY = '24:00';

/** Props of {@link TimeSelect24}. */
export interface TimeSelect24Props
    extends Omit<SelectProps, 'value' | 'onChange' | 'children' | 'multiple' | 'size'> {
    /** Current `HH:mm` value, `''` when unset. */
    readonly value: string;
    /** Called with the picked `HH:mm` value. */
    readonly onValueChange: (value: string) => void;
    /** Offer `24:00` as the last option (closing times only). */
    readonly allowEndOfDay?: boolean;
    /** Text of the empty option, shown while no time is set. */
    readonly placeholder?: string;
}

/**
 * Every `HH:mm` of the day on the grid, optionally followed by `24:00`.
 *
 * @param params.allowEndOfDay - Append {@link END_OF_DAY}.
 * @returns The option values, ascending.
 */
export function buildTimeOptions({
    allowEndOfDay = false
}: {
    readonly allowEndOfDay?: boolean;
} = {}): readonly string[] {
    const options: string[] = [];
    for (let minutes = 0; minutes < 24 * 60; minutes += TIME_SELECT_STEP_MINUTES) {
        const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
        const mm = String(minutes % 60).padStart(2, '0');
        options.push(`${hh}:${mm}`);
    }
    if (allowEndOfDay) options.push(END_OF_DAY);
    return options;
}

/**
 * The 24-hour time select.
 *
 * @param props - See {@link TimeSelect24Props}.
 * @returns A kit `Select` listing `HH:mm` options.
 */
export function TimeSelect24({
    value,
    onValueChange,
    allowEndOfDay = false,
    placeholder = '--:--',
    ...rest
}: TimeSelect24Props) {
    const options = buildTimeOptions({ allowEndOfDay });
    // Keep an off-grid stored value selectable instead of dropping it.
    const offGrid = value !== '' && !options.includes(value);
    return (
        <Select
            {...rest}
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
        >
            {value === '' ? <option value="">{placeholder}</option> : null}
            {offGrid ? <option value={value}>{value}</option> : null}
            {options.map((option) => (
                <option
                    key={option}
                    value={option}
                >
                    {option}
                </option>
            ))}
        </Select>
    );
}
