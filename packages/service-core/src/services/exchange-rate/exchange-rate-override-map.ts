import type { ExchangeRate } from '@repo/schemas';

type RateKeyFields = Pick<ExchangeRate, 'fromCurrency' | 'toCurrency'> &
    Partial<Pick<ExchangeRate, 'rateType'>>;

/** Builds a lookup key for a currency pair and optional rate type. */
export function createRateKey({ fromCurrency, toCurrency, rateType }: RateKeyFields): string {
    return `${fromCurrency}-${toCurrency}-${rateType ?? 'ANY'}`;
}

/** Indexes newest-first active overrides, preserving the first rate for each pair and type. */
export function createManualOverrideMap<TRate extends RateKeyFields>({
    rates
}: {
    readonly rates: readonly TRate[];
}): Map<string, TRate> {
    const map = new Map<string, TRate>();
    for (const rate of rates) {
        const key = createRateKey(rate);
        if (!map.has(key)) {
            map.set(key, rate);
        }
    }
    return map;
}
