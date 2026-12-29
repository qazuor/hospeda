/** A recurring charge: what it costs and every how many months. */
export interface RecurringLine {
    /** In centavos. */
    readonly amountMinor: number;
    readonly everyMonths: 1 | 3 | 6 | 12;
}

/** The monthly recurring revenue of some charges, in centavos. */
export interface Mrr {
    readonly mrrMinor: number;
    /** The same charges over a whole year. It is exact: only the monthly figure is rounded. */
    readonly annualRunRateMinor: number;
}

/**
 * HOS-3712 (M1): adds the charges as whole yearly amounts and divides by twelve once, rounding to
 * the nearest centavo. Rounding each charge instead would drift by a centavo per subscription.
 *
 * @param lines - The recurring charges that count.
 * @returns Their monthly and yearly revenue.
 */
export function computeMrr(lines: readonly RecurringLine[]): Mrr {
    const annualRunRateMinor = lines.reduce(
        (total, { amountMinor, everyMonths }) => total + amountMinor * (12 / everyMonths),
        0
    );
    return { mrrMinor: Math.round(annualRunRateMinor / 12), annualRunRateMinor };
}
