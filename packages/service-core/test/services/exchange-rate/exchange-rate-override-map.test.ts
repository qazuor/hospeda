import { ExchangeRateTypeEnum, PriceCurrencyEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { createManualOverrideMap } from '../../../src/services/exchange-rate/exchange-rate-override-map';

describe('createManualOverrideMap', () => {
    it('keeps the newest active override for a pair and indexes other rate types separately', () => {
        const pair = { fromCurrency: PriceCurrencyEnum.USD, toCurrency: PriceCurrencyEnum.ARS };
        const newest = { ...pair, rateType: ExchangeRateTypeEnum.BLUE, rate: 1500 };
        const older = { ...newest, rate: 1400 };
        const official = { ...pair, rateType: ExchangeRateTypeEnum.OFICIAL, rate: 1300 };

        const rates = createManualOverrideMap({ rates: [newest, older, official] });

        expect(rates.size).toBe(2);
        expect(rates.get('USD-ARS-blue')).toBe(newest);
        expect(rates.get('USD-ARS-oficial')).toBe(official);
    });
});
