/**
 * HOS-288 regression — `DestinationService.getAccommodations`
 * (`GET /api/v1/public/destinations/:id/accommodations`) must not leak
 * soft-deleted, non-PUBLIC or non-ACTIVE accommodations.
 *
 * The method called the BASE `accommodationModel.findAll({ destinationId })`
 * with no other predicate, so it returned every row for the destination:
 * soft-deleted ones (production had 107), `PRIVATE`/`RESTRICTED` ones, and
 * `DRAFT`/`INACTIVE`/`ARCHIVED` ones.
 *
 * HOS-288 fixed it with two layers; HOS-3969 moved the read to a bounded
 * `findAllRows`, which has no soft-delete default, so the layer split changed:
 *   - `deletedAt: null` is now passed EXPLICITLY by the service (the second
 *     suite below proves it really reaches SQL, using a REAL
 *     `AccommodationModel` with a mocked Drizzle client injected via `setDb()`).
 *   - `publicationStatus = PUBLISHED` (which replaced the accommodation's
 *     `visibility`/`lifecycleState` in V6.9b, HOS-1641) stays EXPLICIT here,
 *     because it must not become a model default (admin has to see every
 *     state, an owner their own `DRAFT`). The first suite asserts it is passed.
 */
import { AccommodationModel, DestinationModel, resetDb, setDb } from '@repo/db';
import type { GetDestinationAccommodationsInput } from '@repo/schemas';
import { PublicationStatusEnum, RoleEnum, VisibilityEnum } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DestinationService } from '../../../src/services/destination/destination.service';
import type { ServiceLogger } from '../../../src/utils/service-logger';
import { DestinationFactoryBuilder } from '../../factories/destinationFactory';
import { expectSuccess } from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as import('vitest').Mock;

// ---------------------------------------------------------------------------
// SQL-clause introspection helpers. Local copy of
// packages/db/test/utils/soft-delete-clause.ts, which cannot be imported across
// the package boundary; kept in sync by hand, OR guard included.
// ---------------------------------------------------------------------------

type QueryChunk = { value?: unknown[] };

function chunksOf(clause: unknown): QueryChunk[] | undefined {
    return (clause as { queryChunks?: QueryChunk[] } | undefined)?.queryChunks;
}

function operatorOf(clause: unknown): string | undefined {
    const chunks = chunksOf(clause);
    const middle = chunks?.[2]?.value?.[0];
    return typeof middle === 'string' ? middle : undefined;
}

/**
 * True when `sql.join` interleaved these chunks with ` and ` separators.
 *
 * `and(...)` and `or(...)` compile to the SAME `['(', <joined>, ')']` shape; only the
 * separator at the odd indices tells them apart. Flattening without this check reads a
 * disjunction as a conjunction, so a clause where `deleted_at IS NULL` is merely one
 * branch of an `or(...)` — a query that DOES return soft-deleted rows — would satisfy
 * `hasSoftDeleteCondition`. Mirrors `packages/db/test/utils/soft-delete-clause.ts`,
 * which cannot be imported across the package boundary.
 */
function isAndJoined(innerChunks: QueryChunk[]): boolean {
    for (let i = 1; i < innerChunks.length; i += 2) {
        if (innerChunks[i]?.value?.[0] !== ' and ') return false;
    }
    return true;
}

function flattenAndConditions(clause: unknown): unknown[] {
    if (clause === undefined) return [];
    const chunks = chunksOf(clause);
    if (!chunks) return [clause];
    // HOS-3969: `findAllRows` composes the filter through `and(x)` with a single
    // argument, which wraps the group one level deeper than the multi-arg `and`
    // the old `findAll` path captured. Descend through that wrapper.
    if (chunks.length === 1 && chunksOf(chunks[0])) return flattenAndConditions(chunks[0]);
    const isGroupWrapper =
        chunks?.length === 3 && chunks[0]?.value?.[0] === '(' && chunks[2]?.value?.[0] === ')';
    if (!isGroupWrapper) return [clause];
    const innerChunks = chunksOf(chunks?.[1]);
    if (!innerChunks) return [clause];
    // An OR group is opaque: its branches are alternatives, not conjuncts.
    if (!isAndJoined(innerChunks)) return [clause];
    return innerChunks.filter((_, i) => i % 2 === 0);
}

/** True when the clause carries an `IS NULL` on a column named `deleted_at`. */
function hasSoftDeleteCondition(clause: unknown): boolean {
    return flattenAndConditions(clause).some((c) => {
        if (operatorOf(c) !== ' is null') return false;
        const column = chunksOf(c)?.[1] as unknown as { name?: string } | undefined;
        return column?.name === 'deleted_at';
    });
}

/** Mock for the `db.select().from().where().limit()` chain that `findAllRows` drives. */
function makeFindAllDbMock(opts: {
    items?: unknown[];
    total?: number;
    captureWhere?: (clause: SQL | undefined) => void;
}) {
    const { items = [], total = 0, captureWhere } = opts;

    const countWhereFn = vi.fn().mockResolvedValue([{ count: total }]);
    const countFromFn = vi.fn().mockReturnValue({ where: countWhereFn });

    const limitFn = vi.fn().mockResolvedValue(items);
    const itemsWhereFn = vi.fn((clause: SQL | undefined) => {
        captureWhere?.(clause);
        return { limit: limitFn };
    });
    const itemsFromFn = vi.fn().mockReturnValue({ where: itemsWhereFn });

    let callN = 0;
    const selectFn = vi.fn().mockImplementation(() => {
        callN += 1;
        if (callN <= 1) return { from: itemsFromFn };
        return { from: countFromFn };
    });

    return { select: selectFn };
}

// ---------------------------------------------------------------------------

const ADMIN_ACTOR = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };

describe('DestinationService.getAccommodations — HOS-288 public read predicates', () => {
    describe('publicationStatus (explicit at this call site)', () => {
        let service: DestinationService;
        let destinationModelMock: DestinationModel;
        let accommodationModelMock: AccommodationModel;
        let loggerMock: ServiceLogger;

        beforeEach(() => {
            destinationModelMock = createTypedModelMock(DestinationModel, []);
            accommodationModelMock = createTypedModelMock(AccommodationModel, ['search']);
            loggerMock = createLoggerMock();
            service = createServiceTestInstance(
                DestinationService,
                destinationModelMock,
                loggerMock
            );
            (service as unknown as { accommodationModel: AccommodationModel }).accommodationModel =
                accommodationModelMock;
        });

        it('restricts the query to PUBLISHED rows of the destination', async () => {
            const destination = new DestinationFactoryBuilder()
                .with({ visibility: VisibilityEnum.PUBLIC })
                .build();
            asMock(destinationModelMock.findById).mockResolvedValue(destination);
            asMock(accommodationModelMock.findAllRows).mockResolvedValue([]);

            const params: GetDestinationAccommodationsInput = {
                destinationId: destination.id,
                page: 1,
                pageSize: 20
            };
            const result = await service.getAccommodations(ADMIN_ACTOR, params);

            expectSuccess(result);
            const [input] = asMock(accommodationModelMock.findAllRows).mock.calls[0] ?? [];
            // PUBLISHED is the only state an anonymous caller may see (AC:V5:5,
            // HOS-1641); `updateAccommodationsCount` counts with the same predicate.
            // HOS-3969: the read is a bounded `findAllRows`, so `deletedAt` is
            // passed explicitly — the model default no longer applies here.
            expect(input?.where).toEqual({
                destinationId: destination.id,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                deletedAt: null
            });
        });
    });

    describe('soft delete (explicit in the findAllRows where, REAL AccommodationModel)', () => {
        let service: DestinationService;
        let destinationModelMock: DestinationModel;
        let loggerMock: ServiceLogger;

        beforeEach(() => {
            destinationModelMock = createTypedModelMock(DestinationModel, []);
            loggerMock = createLoggerMock();
            service = createServiceTestInstance(
                DestinationService,
                destinationModelMock,
                loggerMock
            );
            (service as unknown as { accommodationModel: AccommodationModel }).accommodationModel =
                new AccommodationModel();
        });

        afterEach(() => {
            resetDb();
            vi.restoreAllMocks();
        });

        it('excludes soft-deleted accommodations through the service-passed condition', async () => {
            const destination = new DestinationFactoryBuilder()
                .with({ visibility: VisibilityEnum.PUBLIC })
                .build();
            asMock(destinationModelMock.findById).mockResolvedValue(destination);

            let capturedWhere: SQL | undefined;
            setDb(
                makeFindAllDbMock({
                    captureWhere: (clause) => {
                        capturedWhere = clause;
                    }
                }) as never
            );

            const result = await service.getAccommodations(ADMIN_ACTOR, {
                destinationId: destination.id,
                page: 1,
                pageSize: 20
            });

            expectSuccess(result);
            expect(hasSoftDeleteCondition(capturedWhere)).toBe(true);
        });
    });
});
