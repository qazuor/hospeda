/**
 * HOS-3947 (AC-F1-9.1): one rate in force per currency pair and type.
 */
import { exchangeRates } from '@repo/db';
import {
    ExchangeRateSourceEnum,
    ExchangeRateTypeEnum,
    PermissionEnum,
    PriceCurrencyEnum,
    RoleEnum
} from '@repo/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { ExchangeRateService } from '../../../src/services/exchange-rate/exchange-rate.service.js';
import { ExchangeRateFetcher } from '../../../src/services/exchange-rate/exchange-rate-fetcher.js';
import type { Actor } from '../../../src/types/index.js';
import { getServiceTestDb } from './helpers.js';

const service = new ExchangeRateService({});
const { USD, ARS, BRL } = PriceCurrencyEnum;
const { BLUE, OFICIAL } = ExchangeRateTypeEnum;
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);

const automatic = {
    fromCurrency: USD,
    toCurrency: ARS,
    rateType: BLUE,
    inverseRate: 0.001,
    source: ExchangeRateSourceEnum.DOLARAPI
};
const manual = { ...automatic, source: ExchangeRateSourceEnum.MANUAL, isManualOverride: true };

const actor = (permissions: PermissionEnum[]): Actor => ({
    id: crypto.randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions
});
const viewer = actor([PermissionEnum.EXCHANGE_RATE_VIEW]);

/**
 * USD/ARS blue: history, a manual in force and a newer automatic. USD/ARS oficial: an expired
 * manual over automatic rows. BRL/ARS oficial: one automatic.
 */
async function seed(): Promise<void> {
    await getServiceTestDb()
        .insert(exchangeRates)
        .values([
            { ...automatic, rate: 1001, fetchedAt: at(-300) },
            { ...automatic, rate: 1002, fetchedAt: at(-200) },
            { ...manual, rate: 1400, fetchedAt: at(-100), createdAt: at(-100) },
            {
                ...manual,
                rate: 1500,
                fetchedAt: at(-90),
                createdAt: at(-90),
                expiresAt: at(60)
            },
            { ...automatic, rate: 1003, fetchedAt: at(-1) },
            { ...automatic, rate: 2001, rateType: OFICIAL, fetchedAt: at(-50) },
            { ...automatic, rate: 2002, rateType: OFICIAL, fetchedAt: at(-40) },
            {
                ...manual,
                rate: 2500,
                rateType: OFICIAL,
                fetchedAt: at(-10),
                createdAt: at(-10),
                expiresAt: at(-5)
            },
            { ...automatic, rate: 300, fromCurrency: BRL, rateType: OFICIAL, fetchedAt: at(-30) }
        ]);
}

const list = async (params: Partial<Parameters<typeof service.listCurrentRates>[1]> = {}) => {
    const result = await service.listCurrentRates(viewer, { page: 1, pageSize: 20, ...params });
    if (!result.data) throw new Error(result.error?.message);
    return result.data;
};
const ratesOf = ({ items }: { items: ReadonlyArray<{ rate: number }> }) =>
    items.map(({ rate }) => rate).sort((a, b) => a - b);

describe('ExchangeRateService.listCurrentRates against PostgreSQL', () => {
    afterEach(async () => {
        await getServiceTestDb().delete(exchangeRates);
    });

    it('returns one row per pair and type: the manual in force, never the expired one', async () => {
        await seed();

        const result = await list();

        expect(ratesOf(result)).toEqual([300, 1500, 2002]);
        expect(result.total).toBe(3);
        expect(result.items[0]).not.toHaveProperty('position');
    });

    it('agrees with the rate the public conversion uses', async () => {
        await seed();
        const fetcher = new ExchangeRateFetcher({
            // Only the stored rates are read here.
            dolarApiClient: {} as never,
            exchangeRateApiClient: {} as never,
            exchangeRateModel: (service as unknown as { model: never }).model
        });

        for (const item of (await list()).items) {
            const { fromCurrency, toCurrency, rateType } = item;
            expect(await fetcher.getRate({ fromCurrency, toCurrency, rateType })).toMatchObject({
                id: item.id
            });
        }
    });

    it('breaks a tie by id instead of repeating the pair', async () => {
        const fetchedAt = at(-1);
        const rows = await getServiceTestDb()
            .insert(exchangeRates)
            .values([1, 2, 3].map((rate) => ({ ...automatic, rate, fetchedAt })))
            .returning({ id: exchangeRates.id });

        const result = await list();

        const highest = rows
            .map(({ id }) => id)
            .sort()
            .at(-1);
        expect(result.items.map(({ id }) => id)).toEqual([highest]);
        expect(result.total).toBe(1);
    });

    it('pages over the winners, in a stable order, with the whole total', async () => {
        await seed();
        const whole = await list();

        const first = await list({ page: 1, pageSize: 2 });
        const second = await list({ page: 2, pageSize: 2 });

        expect(first.items).toHaveLength(2);
        expect(second.items).toHaveLength(1);
        expect([...first.items, ...second.items]).toEqual(whole.items);
        expect([first.total, second.total]).toEqual([3, 3]);
        // The two USD rows come together: ordered by currency before type.
        const currencies = whole.items.map(({ fromCurrency }) => fromCurrency);
        expect(currencies[1]).toBe(USD);
    });

    it('filters among the winners without changing who wins', async () => {
        await seed();

        const automaticOnly = await list({ filters: { isManualOverride: false } });
        const bySource = await list({ filters: { source: ExchangeRateSourceEnum.MANUAL } });
        const byPair = await list({ filters: { fromCurrency: USD, rateType: OFICIAL } });

        // USD/ARS blue is manual, so it is absent: its automatic row does not step in.
        expect(ratesOf(automaticOnly)).toEqual([300, 2002]);
        expect(automaticOnly.total).toBe(2);
        expect(ratesOf(bySource)).toEqual([1500]);
        expect(ratesOf(byPair)).toEqual([2002]);
    });

    it('needs no permission, like the latest rates: the route is what gates it', async () => {
        await seed();

        const current = await service.listCurrentRates(actor([]), { page: 1, pageSize: 20 });

        expect(current.error).toBeUndefined();
        expect(current.data?.total).toBeGreaterThan(0);
    });

    it('rejects a page out of range before reading', async () => {
        const result = await service.listCurrentRates(viewer, { page: 0, pageSize: 20 });

        expect(result.error?.code).toBe('VALIDATION_ERROR');
    });
});
