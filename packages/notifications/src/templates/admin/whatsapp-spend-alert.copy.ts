/**
 * Spanish copy of the WhatsApp spend alert (HOS-3020), shared by the template
 * and the subject line so both say the same month and the same amounts.
 *
 * @module templates/admin/whatsapp-spend-alert.copy
 */

const MONTH_NAMES = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre'
] as const;

/**
 * Spanish name of a `YYYY-MM` month. The month is already the Argentina month
 * the alert was computed for, so no time zone is applied here.
 *
 * @param input.month - `YYYY-MM`.
 * @returns `{ name, label }`, e.g. `diciembre` and `diciembre de 2026`. An
 *   unreadable month comes back as given.
 */
export function spendMonthName({ month }: { readonly month: string }): {
    readonly name: string;
    readonly label: string;
} {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    const name = match ? MONTH_NAMES[Number(match[2]) - 1] : undefined;
    if (!match || !name) return { name: month, label: month };
    return { name, label: `${name} de ${match[1]}` };
}

/**
 * Formats micro-USD as `US$ 5,12` (es-AR grouping).
 *
 * @param input.microUsd - Amount in micro-USD.
 * @param input.minDecimals - Minimum fraction digits.
 * @param input.maxDecimals - Maximum fraction digits.
 * @returns The formatted amount.
 */
export function formatSpendUsd({
    microUsd,
    minDecimals,
    maxDecimals
}: {
    readonly microUsd: number;
    readonly minDecimals: number;
    readonly maxDecimals: number;
}): string {
    const usd = microUsd / 1_000_000;
    return `US$ ${usd.toLocaleString('es-AR', {
        minimumFractionDigits: minDecimals,
        maximumFractionDigits: maxDecimals
    })}`;
}

/**
 * A threshold as the owner typed it: `US$ 5`, or `US$ 7,50` when not whole.
 *
 * @param input.microUsd - Threshold in micro-USD.
 * @returns The formatted threshold.
 */
export function formatThresholdUsd({ microUsd }: { readonly microUsd: number }): string {
    const whole = microUsd % 1_000_000 === 0;
    return formatSpendUsd({ microUsd, minDecimals: whole ? 0 : 2, maxDecimals: 2 });
}

/**
 * Subject of the WhatsApp spend alert.
 *
 * @param input.month - `YYYY-MM`.
 * @param input.thresholdMicroUsd - Threshold crossed; `0` is the unpriced alert.
 * @returns The Spanish subject line.
 *
 * @example
 * ```ts
 * buildWhatsAppSpendAlertSubject({ month: '2026-12', thresholdMicroUsd: 5_000_000 });
 * // => 'WhatsApp: el gasto de diciembre superó US$ 5'
 * ```
 */
export function buildWhatsAppSpendAlertSubject({
    month,
    thresholdMicroUsd
}: {
    readonly month: string;
    readonly thresholdMicroUsd: number;
}): string {
    if (thresholdMicroUsd === 0) return 'WhatsApp: hay mensajes cobrables sin precio cargado';
    const { name } = spendMonthName({ month });
    return `WhatsApp: el gasto de ${name} superó ${formatThresholdUsd({ microUsd: thresholdMicroUsd })}`;
}
