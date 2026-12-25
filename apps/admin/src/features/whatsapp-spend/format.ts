/**
 * Money helpers of the WhatsApp spend screens (HOS-3020). The API speaks integer
 * micro-USD; people read and type USD.
 */

const MICRO_PER_USD = 1_000_000;

/** Formats micro-USD in the admin's locale, with up to four decimals. */
export function formatUsd({
    microUsd,
    locale
}: {
    readonly microUsd: number;
    readonly locale: string;
}): string {
    return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 4
    }).format(microUsd / MICRO_PER_USD);
}

/** Micro-USD as the plain number an input shows. */
export function microToInput(microUsd: number): string {
    return String(microUsd / MICRO_PER_USD);
}

/**
 * Parses a typed USD amount (comma or point decimals).
 *
 * @returns Micro-USD, or `null` when the text is not a non-negative number.
 */
export function inputToMicro(text: string): number | null {
    const trimmed = text.trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
    return Math.round(Number(trimmed) * MICRO_PER_USD);
}
