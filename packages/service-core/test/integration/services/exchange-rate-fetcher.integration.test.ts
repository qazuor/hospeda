import { ExchangeRateModel, exchangeRates } from '@repo/db';
import { ExchangeRateSourceEnum, ExchangeRateTypeEnum, PriceCurrencyEnum } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DolarApiClient } from '../../../src/services/exchange-rate/clients/dolar-api.client.js';
import { ExchangeRateApiClient } from '../../../src/services/exchange-rate/clients/exchange-rate-api.client.js';
import { ExchangeRateFetcher } from '../../../src/services/exchange-rate/exchange-rate-fetcher.js';
import { getServiceTestDb } from './helpers.js';

const pair = { fromCurrency: PriceCurrencyEnum.USD, toCurrency: PriceCurrencyEnum.ARS };
const blue = { ...pair, rateType: ExchangeRateTypeEnum.BLUE };

async function seedRates({ activeManual }: { readonly activeManual: boolean }) {
    const db = getServiceTestDb();
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    const ordinary = {
        ...blue,
        rate: 1000,
        inverseRate: 0.001,
        source: ExchangeRateSourceEnum.DOLARAPI,
        fetchedAt: at(-2)
    };
    const manual = {
        ...ordinary,
        source: ExchangeRateSourceEnum.MANUAL,
        isManualOverride: true,
        fetchedAt: at(-1),
        expiresAt: at(activeManual ? 60 : -1)
    };

    await db.insert(exchangeRates).values([
        ...Array.from({ length: 55 }, (_, index) => ({
            ...ordinary,
            fetchedAt: at(-60 - index)
        })),
        ordinary,
        { ...ordinary, rate: 2000, rateType: ExchangeRateTypeEnum.OFICIAL, fetchedAt: at(-1) },
        { ...ordinary, rate: 3000, fromCurrency: PriceCurrencyEnum.BRL, fetchedAt: at(-1) },
        { ...manual, rate: 1400, createdAt: at(-20) },
        { ...manual, rate: 1500, createdAt: at(-10) }
    ]);

    const dolarApiClient = new DolarApiClient();
    const exchangeRateApiClient = new ExchangeRateApiClient({ apiKey: 'test-fixture' });
    vi.spyOn(dolarApiClient, 'fetchAll').mockResolvedValue({
        rates: [ordinary],
        errors: [],
        fetchedAt: ordinary.fetchedAt
    });
    vi.spyOn(exchangeRateApiClient, 'fetchLatestRates').mockResolvedValue({
        rates: [],
        errors: [],
        fetchedAt: ordinary.fetchedAt
    });
    return {
        db,
        fetcher: new ExchangeRateFetcher({
            dolarApiClient,
            exchangeRateApiClient,
            exchangeRateModel: new ExchangeRateModel()
        })
    };
}

describe('exchange rate selection against PostgreSQL', () => {
    afterEach(async () => {
        vi.restoreAllMocks();
        await getServiceTestDb().delete(exchangeRates);
    });

    it('uses the newest active manual override and does not store an automated rate', async () => {
        const { db, fetcher } = await seedRates({ activeManual: true });

        expect(await fetcher.getRate(blue)).toMatchObject({ rate: 1500, isManualOverride: true });
        expect(await fetcher.fetchAndStore()).toMatchObject({ stored: 0, fromManualOverride: 1 });
        expect(await db.select().from(exchangeRates)).toHaveLength(60);
    });

    it('uses the newest non-manual rate for the requested pair and optional type', async () => {
        const { db, fetcher } = await seedRates({ activeManual: false });

        expect(await db.select().from(exchangeRates)).toHaveLength(60);
        expect(await fetcher.getRate(blue)).toMatchObject({ rate: 1000, isManualOverride: false });
        expect(await fetcher.getRate(pair)).toMatchObject({ rate: 2000, isManualOverride: false });
    });
});
