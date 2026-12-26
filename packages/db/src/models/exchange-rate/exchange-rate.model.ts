import type {
    ExchangeRate,
    ExchangeRateSearchInput,
    ExchangeRateTypeEnum,
    PriceCurrencyEnum
} from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import {
    and,
    asc,
    count,
    desc,
    eq,
    getTableColumns,
    gt,
    gte,
    isNull,
    lte,
    max,
    or,
    sql
} from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { exchangeRates } from '../../schemas/exchange-rate/exchange-rate.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Filters of the current rates. They select among the rates in force, never which one is. */
export type CurrentExchangeRateFilters = Pick<
    ExchangeRateSearchInput,
    'fromCurrency' | 'toCurrency' | 'rateType' | 'source' | 'isManualOverride'
>;

export class ExchangeRateModel extends BaseModelImpl<ExchangeRate> {
    protected table = exchangeRates;
    public entityName = 'exchange_rates';

    protected getTableName(): string {
        return 'exchangeRates';
    }

    /**
     * Finds the most recent exchange rate for a specific currency pair.
     * Returns the latest rate ordered by fetchedAt in descending order.
     *
     * @param input - Search parameters
     * @param input.fromCurrency - Source currency code
     * @param input.toCurrency - Target currency code
     * @param input.rateType - Optional rate type filter (SPOT, OFFICIAL, BLUE, etc.)
     * @returns Promise resolving to the latest exchange rate or null if not found
     *
     * @example
     * ```typescript
     * const latestRate = await model.findLatestRate({
     *   fromCurrency: PriceCurrencyEnum.USD,
     *   toCurrency: PriceCurrencyEnum.ARS,
     *   rateType: ExchangeRateTypeEnum.BLUE
     * });
     * ```
     */
    async findLatestRate(
        input: {
            fromCurrency: PriceCurrencyEnum;
            toCurrency: PriceCurrencyEnum;
            rateType?: ExchangeRateTypeEnum;
        },
        tx?: DrizzleClient
    ): Promise<ExchangeRate | null> {
        const db = this.getClient(tx);
        const { fromCurrency, toCurrency, rateType } = input;

        const whereClauses = [
            eq(exchangeRates.fromCurrency, fromCurrency),
            eq(exchangeRates.toCurrency, toCurrency)
        ];

        if (rateType) {
            whereClauses.push(eq(exchangeRates.rateType, rateType));
        }

        const result = await db
            .select()
            .from(exchangeRates)
            .where(and(...whereClauses))
            .orderBy(desc(exchangeRates.fetchedAt))
            .limit(1);

        return (result[0] ?? null) as ExchangeRate | null;
    }

    /**
     * Finds the latest exchange rates for all currency pair/type combinations.
     * Returns one row per unique (fromCurrency, toCurrency, rateType) combination,
     * selecting the most recent rate by fetchedAt.
     *
     * @param input - Optional pagination parameters
     * @param input.limit - Maximum number of results (default: 100)
     * @param input.offset - Number of results to skip (default: 0)
     * @returns Promise resolving to array of latest exchange rates
     *
     * @example
     * ```typescript
     * const latestRates = await model.findLatestRates({ limit: 50 });
     * ```
     */
    async findLatestRates(
        input?: {
            limit?: number;
            offset?: number;
        },
        tx?: DrizzleClient
    ): Promise<ExchangeRate[]> {
        const db = this.getClient(tx);
        const { limit = 100, offset = 0 } = input ?? {};

        const subquery = db
            .select({
                fromCurrency: exchangeRates.fromCurrency,
                toCurrency: exchangeRates.toCurrency,
                rateType: exchangeRates.rateType,
                maxFetchedAt: max(exchangeRates.fetchedAt)
            })
            .from(exchangeRates)
            .groupBy(exchangeRates.fromCurrency, exchangeRates.toCurrency, exchangeRates.rateType)
            .as('latest');

        const results = await db
            .select()
            .from(exchangeRates)
            .innerJoin(
                subquery,
                and(
                    eq(exchangeRates.fromCurrency, subquery.fromCurrency),
                    eq(exchangeRates.toCurrency, subquery.toCurrency),
                    eq(exchangeRates.rateType, subquery.rateType),
                    eq(exchangeRates.fetchedAt, subquery.maxFetchedAt)
                )
            )
            .limit(limit)
            .offset(offset);

        // DRIZZLE-LIMITATION: select with subquery join returns row.exchange_rates as joined-table shape with branded enum (PriceCurrencyEnum) columns; ExchangeRate entity uses unbranded domain enum types.
        return results.map((row) => row.exchange_rates) as unknown as ExchangeRate[];
    }

    /**
     * Lists the exchange rate in force of every currency pair and type, one row each.
     *
     * Same precedence as the public conversion (`ExchangeRateFetcher.getRate`): the newest
     * non-expired manual override wins; without one, the non-manual rate with the latest
     * `fetchedAt`. Ties go to the highest `id`. The winner is picked first; filters, count and
     * page apply to the winners.
     *
     * @param input - Filters over the rates in force, and the page to return.
     * @param tx - Optional transaction client.
     * @returns The page, ordered by pair and type, and the total of rates in force that match.
     */
    async findCurrentRates(
        input: {
            readonly filters?: CurrentExchangeRateFilters;
            readonly page: number;
            readonly pageSize: number;
        },
        tx?: DrizzleClient
    ): Promise<{ items: ExchangeRate[]; total: number }> {
        const db = this.getClient(tx);
        const { filters = {}, page, pageSize } = input;

        const ranked = db
            .select({
                ...getTableColumns(exchangeRates),
                position: sql<number>`row_number() over (
                    partition by ${exchangeRates.fromCurrency}, ${exchangeRates.toCurrency}, ${exchangeRates.rateType}
                    order by ${exchangeRates.isManualOverride} desc,
                        case when ${exchangeRates.isManualOverride}
                            then ${exchangeRates.createdAt} else ${exchangeRates.fetchedAt} end desc,
                        ${exchangeRates.id} desc
                )`.as('position')
            })
            .from(exchangeRates)
            .where(
                or(
                    eq(exchangeRates.isManualOverride, false),
                    isNull(exchangeRates.expiresAt),
                    gt(exchangeRates.expiresAt, new Date())
                )
            )
            .as('ranked');

        const whereClauses: SQL[] = [eq(ranked.position, 1)];
        if (filters.fromCurrency) {
            whereClauses.push(eq(ranked.fromCurrency, filters.fromCurrency));
        }
        if (filters.toCurrency) {
            whereClauses.push(eq(ranked.toCurrency, filters.toCurrency));
        }
        if (filters.rateType) {
            whereClauses.push(eq(ranked.rateType, filters.rateType));
        }
        if (filters.source) {
            whereClauses.push(eq(ranked.source, filters.source));
        }
        if (filters.isManualOverride !== undefined) {
            whereClauses.push(eq(ranked.isManualOverride, filters.isManualOverride));
        }
        const whereClause = and(...whereClauses);

        const [rows, totalResult] = await Promise.all([
            db
                .select()
                .from(ranked)
                .where(whereClause)
                .orderBy(asc(ranked.fromCurrency), asc(ranked.toCurrency), asc(ranked.rateType))
                .limit(pageSize)
                .offset((page - 1) * pageSize),
            db.select({ count: count() }).from(ranked).where(whereClause)
        ]);

        return {
            // DRIZZLE-LIMITATION: Drizzle infers branded pgEnum types for currency/rate columns; ExchangeRate entity uses domain enum unions identical at runtime.
            items: rows.map(
                ({ position: _position, ...rate }) => rate
            ) as unknown as ExchangeRate[],
            total: Number(totalResult[0]?.count ?? 0)
        };
    }

    /**
     * Finds historical exchange rates for a specific currency pair.
     * Returns rates ordered by fetchedAt in descending order (newest first).
     * Supports pagination through limit and offset parameters.
     *
     * @param input - Search parameters
     * @param input.fromCurrency - Source currency code
     * @param input.toCurrency - Target currency code
     * @param input.rateType - Optional rate type filter
     * @param input.limit - Maximum number of results (default: 20)
     * @param input.offset - Number of results to skip (default: 0)
     * @returns Promise resolving to array of historical exchange rates
     *
     * @example
     * ```typescript
     * const history = await model.findRateHistory({
     *   fromCurrency: PriceCurrencyEnum.USD,
     *   toCurrency: PriceCurrencyEnum.ARS,
     *   rateType: ExchangeRateTypeEnum.BLUE,
     *   limit: 30
     * });
     * ```
     */
    async findRateHistory(
        input: {
            fromCurrency: PriceCurrencyEnum;
            toCurrency: PriceCurrencyEnum;
            rateType?: ExchangeRateTypeEnum;
            limit?: number;
            offset?: number;
        },
        tx?: DrizzleClient
    ): Promise<ExchangeRate[]> {
        const db = this.getClient(tx);
        const { fromCurrency, toCurrency, rateType, limit = 20, offset = 0 } = input;

        const whereClauses = [
            eq(exchangeRates.fromCurrency, fromCurrency),
            eq(exchangeRates.toCurrency, toCurrency)
        ];

        if (rateType) {
            whereClauses.push(eq(exchangeRates.rateType, rateType));
        }

        const results = await db
            .select()
            .from(exchangeRates)
            .where(and(...whereClauses))
            .orderBy(desc(exchangeRates.fetchedAt))
            .limit(limit)
            .offset(offset);

        // DRIZZLE-LIMITATION: Drizzle infers branded pgEnum types for fromCurrency/toCurrency/rateType columns; ExchangeRate entity uses domain enum unions (PriceCurrencyEnum, ExchangeRateTypeEnum).
        return results as unknown as ExchangeRate[];
    }

    /**
     * Finds all manual override exchange rates.
     * Returns rates where isManualOverride is true,
     * ordered by createdAt in descending order (newest first).
     *
     * @returns Promise resolving to array of manual override rates
     *
     * @example
     * ```typescript
     * const overrides = await model.findManualOverrides();
     * ```
     */
    async findManualOverrides(tx?: DrizzleClient): Promise<ExchangeRate[]> {
        const db = this.getClient(tx);

        const results = await db
            .select()
            .from(exchangeRates)
            .where(eq(exchangeRates.isManualOverride, true))
            .orderBy(desc(exchangeRates.createdAt));

        // DRIZZLE-LIMITATION: Drizzle infers branded pgEnum types for currency/rate type columns; ExchangeRate entity uses domain enum unions identical at runtime.
        return results as unknown as ExchangeRate[];
    }

    /**
     * Finds exchange rates with optional date range filters on fetchedAt.
     * Supports all standard equality filters plus fromDate/toDate range.
     * Results are ordered by fetchedAt descending (newest first).
     *
     * @param input - Search parameters including optional date range
     * @param input.fromCurrency - Optional source currency filter
     * @param input.toCurrency - Optional target currency filter
     * @param input.rateType - Optional rate type filter
     * @param input.source - Optional source filter
     * @param input.isManualOverride - Optional manual override filter
     * @param input.fromDate - Optional lower bound for fetchedAt (inclusive)
     * @param input.toDate - Optional upper bound for fetchedAt (inclusive)
     * @param pagination - Page and pageSize for pagination
     * @returns Promise resolving to paginated exchange rates with total count
     */
    async findAllWithDateRange(
        input: ExchangeRateSearchInput,
        pagination: { page: number; pageSize: number },
        tx?: DrizzleClient
    ): Promise<{ items: ExchangeRate[]; total: number }> {
        const db = this.getClient(tx);
        const { fromDate, toDate, ...eqFilters } = input;
        const { page, pageSize } = pagination;
        const offset = (page - 1) * pageSize;

        const whereClauses: SQL[] = [];

        if (eqFilters.fromCurrency) {
            whereClauses.push(eq(exchangeRates.fromCurrency, eqFilters.fromCurrency));
        }
        if (eqFilters.toCurrency) {
            whereClauses.push(eq(exchangeRates.toCurrency, eqFilters.toCurrency));
        }
        if (eqFilters.rateType) {
            whereClauses.push(eq(exchangeRates.rateType, eqFilters.rateType));
        }
        if (eqFilters.source) {
            whereClauses.push(eq(exchangeRates.source, eqFilters.source));
        }
        if (eqFilters.isManualOverride !== undefined) {
            whereClauses.push(eq(exchangeRates.isManualOverride, eqFilters.isManualOverride));
        }

        if (fromDate) {
            whereClauses.push(gte(exchangeRates.fetchedAt, fromDate));
        }
        if (toDate) {
            whereClauses.push(lte(exchangeRates.fetchedAt, toDate));
        }

        const whereClause = whereClauses.length > 0 ? and(...whereClauses) : undefined;

        const [items, totalResult] = await Promise.all([
            db
                .select()
                .from(exchangeRates)
                .where(whereClause)
                .orderBy(desc(exchangeRates.fetchedAt))
                .limit(pageSize)
                .offset(offset),
            db.select({ count: count() }).from(exchangeRates).where(whereClause)
        ]);

        return {
            // DRIZZLE-LIMITATION: Drizzle infers branded pgEnum types for currency/rate columns; ExchangeRate entity uses domain enum unions identical at runtime.
            items: items as unknown as ExchangeRate[],
            total: Number(totalResult[0]?.count ?? 0)
        };
    }
}

/** Singleton instance of ExchangeRateModel for use across the application. */
export const exchangeRateModel = new ExchangeRateModel();
