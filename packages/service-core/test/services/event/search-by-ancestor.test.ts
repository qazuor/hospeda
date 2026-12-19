/**
 * @file search-by-ancestor.test.ts
 * @description EventService search/count with the `ancestorId` filter (HOS-3154).
 *
 * Events hang from event locations, and those from CITIES, so a department
 * reaches its events through the subtree of destinations below it. The service
 * resolves `ancestorId` (and `destinationId`, AND-ed together) to the matching
 * `event_locations` ids in ONE query, then narrows `events.location_id` with
 * them. The rendered WHERE of that query is checked here; the subtree SQL
 * itself runs against a real database in
 * `packages/db/test/integration/destination-subtree-filter.integration.test.ts`.
 */

import { EventModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        getDb: vi.fn()
    };
});

import * as dbModule from '@repo/db';
import { EventService } from '../../../src/services/event/event.service';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent } from '../../factories/eventFactory';
import { expectSuccess } from '../../helpers/assertions';
import {
    createLoggerMock,
    createTypedModelMock,
    makeEventMediaModelStub
} from '../../utils/modelMockFactory';

const ANCESTOR_UUID = 'd4d4d4d4-d4d4-4d4d-ad4d-d4d4d4d4d4d4';
const DESTINATION_UUID = 'a1a1a1a1-a1a1-4a1a-aa1a-a1a1a1a1a1a1';
const LOCATION_UUID = 'b2b2b2b2-b2b2-4b2b-ab2b-b2b2b2b2b2b2';

const dialect = new PgDialect();

/** Chainable Drizzle-like select mock; `whereMock` captures the WHERE. */
function mockLocationSelect(rows: { id: string }[]) {
    const whereMock = vi.fn().mockResolvedValue(rows);
    const fromMock = vi.fn().mockReturnValue({ where: whereMock });
    const selectMock = vi.fn().mockReturnValue({ from: fromMock });
    (dbModule.getDb as Mock).mockReturnValue({ select: selectMock });
    return { whereMock };
}

/** Renders the WHERE the location query received, with its bound params. */
function renderedWhere(whereMock: Mock): { sql: string; params: unknown[] } {
    const where = whereMock.mock.calls[0]?.[0] as SQL;
    const query = dialect.sqlToQuery(where);
    return { sql: query.sql, params: query.params };
}

describe('EventService — ancestorId filter (HOS-3154)', () => {
    let service: EventService;
    let modelMock: EventModel;
    const actor = createActor({ permissions: [PermissionEnum.EVENT_SOFT_DELETE_VIEW] });

    beforeEach(() => {
        vi.clearAllMocks();
        modelMock = createTypedModelMock(EventModel, ['findAll', 'findAllWithRelations', 'count']);
        service = new EventService({
            model: modelMock,
            logger: createLoggerMock(),
            eventMediaModel: makeEventMediaModelStub() as never
        });
    });

    it('search resolves the subtree locations and narrows events by them', async () => {
        // Arrange
        const { whereMock } = mockLocationSelect([{ id: LOCATION_UUID }]);
        (modelMock.findAllWithRelations as Mock).mockResolvedValue({
            items: [createMockEvent({ locationId: LOCATION_UUID })],
            total: 1
        });

        // Act
        const result = await service.search(actor, {
            ancestorId: ANCESTOR_UUID,
            page: 1,
            pageSize: 10
        });

        // Assert
        expectSuccess(result);
        expect(result.data?.items).toHaveLength(1);
        const { sql, params } = renderedWhere(whereMock);
        expect(sql).toContain('strpos("subtree_destination"."path_ids"');
        expect(params).toContain(ANCESTOR_UUID);
        const call = (modelMock.findAllWithRelations as Mock).mock.calls[0] ?? [];
        // ancestorId is resolved here, never forwarded as an events column filter.
        expect(call[1] as Record<string, unknown>).not.toHaveProperty('ancestorId');
        const extraConditions = call[3] as SQL[];
        const extraSql = extraConditions.map((c) => dialect.sqlToQuery(c));
        expect(
            extraSql.some(
                (q) => q.sql.includes('"location_id" in') && q.params.includes(LOCATION_UUID)
            )
        ).toBe(true);
    });

    it('search returns nothing, without reading events, when the subtree has no location', async () => {
        // Arrange
        mockLocationSelect([]);

        // Act
        const result = await service.search(actor, {
            ancestorId: ANCESTOR_UUID,
            page: 1,
            pageSize: 10
        });

        // Assert
        expectSuccess(result);
        expect(result.data?.total).toBe(0);
        expect(modelMock.findAllWithRelations).not.toHaveBeenCalled();
    });

    it('destinationId + ancestorId narrow the same location query (intersection)', async () => {
        // Arrange
        const { whereMock } = mockLocationSelect([{ id: LOCATION_UUID }]);
        (modelMock.findAllWithRelations as Mock).mockResolvedValue({ items: [], total: 0 });

        // Act
        await service.search(actor, {
            ancestorId: ANCESTOR_UUID,
            destinationId: DESTINATION_UUID,
            page: 1,
            pageSize: 10
        });

        // Assert
        expect(whereMock).toHaveBeenCalledTimes(1);
        const { sql, params } = renderedWhere(whereMock);
        expect(sql).toContain('"event_locations"."destination_id" = ');
        expect(sql).toContain('strpos("subtree_destination"."path_ids"');
        expect(sql).toMatch(/ and /i);
        expect(params).toEqual(expect.arrayContaining([DESTINATION_UUID, ANCESTOR_UUID]));
    });

    it('count applies the same ancestorId resolution as search', async () => {
        // Arrange
        const { whereMock } = mockLocationSelect([{ id: LOCATION_UUID }]);
        (modelMock.count as Mock).mockResolvedValue(4);

        // Act
        const result = await service.count(actor, {
            ancestorId: ANCESTOR_UUID,
            page: 1,
            pageSize: 10
        });

        // Assert
        expectSuccess(result);
        expect(result.data?.count).toBe(4);
        expect(renderedWhere(whereMock).params).toContain(ANCESTOR_UUID);
        const countFilters = (modelMock.count as Mock).mock.calls[0]?.[0] as Record<
            string,
            unknown
        >;
        expect(countFilters).not.toHaveProperty('ancestorId');
    });

    it('count is zero without reading events when the subtree has no location', async () => {
        // Arrange
        mockLocationSelect([]);

        // Act
        const result = await service.count(actor, {
            ancestorId: ANCESTOR_UUID,
            page: 1,
            pageSize: 10
        });

        // Assert
        expectSuccess(result);
        expect(result.data?.count).toBe(0);
        expect(modelMock.count).not.toHaveBeenCalled();
    });
});
