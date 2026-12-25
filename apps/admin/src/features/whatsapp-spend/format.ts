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

/** Digits grouped like thousands (`1.000`): could mean one or one thousand. */
const LOOKS_GROUPED = /^[1-9]\d{0,2}(\.\d{3})+$/;

/** Micro-USD as the plain number an input shows, always accepted back. */
export function microToInput(microUsd: number): string {
    const text = String(microUsd / MICRO_PER_USD);
    return LOOKS_GROUPED.test(text) ? `${text}0` : text;
}

/**
 * Parses a typed USD amount. The point is the only decimal separator, and there
 * is no thousands separator: a comma, or a value like `1.000`, is rejected rather
 * than guessed.
 *
 * @returns Micro-USD, or `null` when the text is not an unambiguous amount.
 */
export function inputToMicro(text: string): number | null {
    const trimmed = text.trim();
    if (!/^\d+(\.\d+)?$/.test(trimmed) || LOOKS_GROUPED.test(trimmed)) return null;
    return Math.round(Number(trimmed) * MICRO_PER_USD);
}
