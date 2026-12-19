import type { DrizzleClient } from '@repo/db';
import { vi } from 'vitest';

/** Captured select query returned by the mock Drizzle transaction. */
export interface MockSelectQuery {
    readonly selection: unknown;
    readonly rows: readonly unknown[];
    readonly from: ReturnType<typeof vi.fn>;
    readonly innerJoin: ReturnType<typeof vi.fn>;
    readonly leftJoin: ReturnType<typeof vi.fn>;
    readonly where: ReturnType<typeof vi.fn>;
    readonly groupBy: ReturnType<typeof vi.fn>;
    readonly having: ReturnType<typeof vi.fn>;
    readonly orderBy: ReturnType<typeof vi.fn>;
    readonly limit: ReturnType<typeof vi.fn>;
    readonly offset: ReturnType<typeof vi.fn>;
}

/** Create a thenable Drizzle select chain backed by predetermined result sets. */
export function createMockDrizzleTx(resultSets: readonly (readonly unknown[])[]): {
    readonly tx: DrizzleClient;
    readonly queries: MockSelectQuery[];
    readonly select: ReturnType<typeof vi.fn>;
} {
    const queries: MockSelectQuery[] = [];
    let resultIndex = 0;
    const select = vi.fn((selection: unknown) => {
        const rows = resultSets[resultIndex] ?? [];
        resultIndex += 1;
        const query: MockSelectQuery = {
            selection,
            rows,
            from: vi.fn(),
            innerJoin: vi.fn(),
            leftJoin: vi.fn(),
            where: vi.fn(),
            groupBy: vi.fn(),
            having: vi.fn(),
            orderBy: vi.fn(),
            limit: vi.fn(),
            offset: vi.fn()
        };
        const chain = Object.assign(Promise.resolve(rows), query);
        for (const method of [
            'from',
            'innerJoin',
            'leftJoin',
            'where',
            'groupBy',
            'having',
            'orderBy',
            'limit',
            'offset'
        ] as const) {
            query[method].mockReturnValue(chain);
        }
        queries.push(query);
        return chain;
    });
    return { tx: { select } as unknown as DrizzleClient, queries, select };
}
