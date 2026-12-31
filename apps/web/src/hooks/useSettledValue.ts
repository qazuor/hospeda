/**
 * @file useSettledValue.ts
 * @description Trailing debounce of a value; the first value passes at once.
 */
import { useEffect, useState } from 'react';

/**
 * @param input.value - The changing value; compare-by-identity, so memoize objects.
 * @param input.delayMs - How long it must stay unchanged.
 * @returns The last value that stayed unchanged for `delayMs`.
 */
export function useSettledValue<T>({
    value,
    delayMs
}: {
    readonly value: T;
    readonly delayMs: number;
}): T {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const timer = setTimeout(() => setSettled(value), delayMs);
        return () => clearTimeout(timer);
    }, [value, delayMs]);
    return settled;
}
