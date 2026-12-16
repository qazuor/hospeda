/**
 * Test doubles for the retired-slug recording that `BaseCrudWrite.update`
 * performs on a slug change (HOS-3080).
 *
 * Unit suites mock the entity models and have no database, so a slug-changing
 * update would otherwise reach the real `EntitySlugHistoryModel` (and, for the
 * services that run without a caller transaction, a real transaction). The
 * stand-ins below replace the two overridable seams on the service instance.
 */

import { type Mock, vi } from 'vitest';

/** The fake transaction handle the stand-in transaction runner injects. */
export const FAKE_SLUG_HISTORY_TX = { __fakeSlugHistoryTx: true } as const;

/** Spies returned by {@link stubSlugHistory}. */
export interface SlugHistoryStub {
    /** Stand-in for `EntitySlugHistoryModel.recordRetiredSlug`. */
    readonly recordRetiredSlug: Mock;
    /**
     * Stand-in for `EntitySlugHistoryModel.lockCurrentSlug`. By default it
     * answers the slug the service's mocked `model.findById` holds, which is
     * what the locked row would hold in a database with no concurrent writer.
     */
    readonly lockCurrentSlug: Mock;
    /** Stand-in for the service's `_runSlugChangeInTransaction`. */
    readonly runSlugChangeInTransaction: Mock;
}

/**
 * Replaces the slug-history seams on one service instance.
 *
 * @param params.service - The service under test.
 * @returns The spies, for assertions.
 */
export function stubSlugHistory({ service }: { readonly service: object }): SlugHistoryStub {
    const recordRetiredSlug = vi.fn().mockResolvedValue(undefined);
    const lockCurrentSlug = vi.fn(async ({ id }: { readonly id: string }) => {
        const model = (service as { readonly model?: { findById?: (id: string) => unknown } })
            .model;
        const row = (await model?.findById?.(id)) as { readonly slug?: unknown } | null | undefined;
        return typeof row?.slug === 'string' ? row.slug : null;
    });
    const runSlugChangeInTransaction = vi.fn(async (run: (tx: unknown) => Promise<unknown>) =>
        run(FAKE_SLUG_HISTORY_TX)
    );
    Object.assign(service, {
        _getSlugHistoryModel: () => ({ recordRetiredSlug, lockCurrentSlug }),
        _runSlugChangeInTransaction: runSlugChangeInTransaction
    });
    return { recordRetiredSlug, lockCurrentSlug, runSlugChangeInTransaction };
}
