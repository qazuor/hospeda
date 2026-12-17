import { EventModel } from '@repo/db';
import {
    EVENT_SUCCESSION_MAX_DEPTH,
    EventSuccessionErrorReason,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

const scheduleRevalidation = vi.fn();
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation })
}));

import { EventService } from '../../../src/services/event/event.service';
import type {
    EventEditionRow,
    EventSuccessionReader
} from '../../../src/services/event/event.succession';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent, createMockEventCreateInput } from '../../factories/eventFactory';
import { expectSuccess } from '../../helpers/assertions';
import { FAKE_SLUG_HISTORY_TX, stubSlugHistory } from '../../helpers/slug-history-doubles';
import {
    createLoggerMock,
    createTypedModelMock,
    makeEventMediaModelStub
} from '../../utils/modelMockFactory';

/**
 * HOS-3086: the succession logic is unit-tested in `event.succession.test.ts`;
 * this file proves `EventService` actually wires it into its write and read
 * paths.
 */

const ID_2027 = '00000000-0000-4000-8000-000000002027';
const ID_2028 = '00000000-0000-4000-8000-000000002028';

const editionRow = (id: string, overrides: Partial<EventEditionRow> = {}): EventEditionRow => ({
    id,
    slug: `fiesta-${id.slice(-4)}`,
    succeededByEventId: null,
    moderationState: ModerationStatusEnum.APPROVED,
    visibility: VisibilityEnum.PUBLIC,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    deletedAt: null,
    ...overrides
});

/** Reader over fixed rows; `log` records every lock and the tx it ran in. */
const readerOver = (rows: readonly EventEditionRow[], log: unknown[][] = []) => {
    const reader: EventSuccessionReader = {
        findEditions: async ({ ids }) => rows.filter((row) => ids.includes(row.id)),
        findPredecessors: async ({ ids }) =>
            rows
                .filter((row) => row.succeededByEventId && ids.includes(row.succeededByEventId))
                .map(({ id, slug, deletedAt }) => ({ id, slug, deletedAt })),
        lockEditions: async ({ ids, tx }) => {
            log.push(['lock', [...ids], tx]);
            return ids;
        }
    };
    return reader;
};

describe('EventService edition succession wiring (HOS-3086)', () => {
    let modelMock: EventModel;
    const editor = createActor({ permissions: [PermissionEnum.EVENT_UPDATE] });

    const makeService = (reader: EventSuccessionReader) => {
        const service = new EventService({
            model: modelMock,
            logger: createLoggerMock(),
            eventMediaModel: makeEventMediaModelStub() as never,
            successionReader: reader
        });
        stubSlugHistory({ service });
        return service;
    };

    beforeEach(() => {
        modelMock = createTypedModelMock(EventModel, [
            'findById',
            'update',
            'findOne',
            'hardDelete'
        ]);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        scheduleRevalidation.mockReset();
    });

    it('rejects a self-link on update with VALIDATION_ERROR and a typed reason', async () => {
        // Arrange
        const existing = createMockEvent({ id: ID_2027 });
        (modelMock.findById as Mock).mockResolvedValue(existing);
        const service = makeService(readerOver([editionRow(ID_2027)]));

        // Act
        const result = await service.update(editor, ID_2027, { succeededByEventId: ID_2027 });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe(EventSuccessionErrorReason.SELF_LINK);
        expect(modelMock.update).not.toHaveBeenCalled();
    });

    it('rejects a cycle on update', async () => {
        // Arrange: 2028 already continues to 2027.
        const existing = createMockEvent({ id: ID_2027 });
        (modelMock.findById as Mock).mockResolvedValue(existing);
        const service = makeService(
            readerOver([editionRow(ID_2027), editionRow(ID_2028, { succeededByEventId: ID_2027 })])
        );

        // Act
        const result = await service.update(editor, ID_2027, { succeededByEventId: ID_2028 });

        // Assert
        expect(result.error?.reason).toBe(EventSuccessionErrorReason.CYCLE);
        expect(modelMock.update).not.toHaveBeenCalled();
    });

    it('accepts a valid link and an unlink (null) on update', async () => {
        // Arrange
        const existing = createMockEvent({ id: ID_2027 });
        (modelMock.findById as Mock).mockResolvedValue(existing);
        (modelMock.update as Mock).mockImplementation(async (_where, patch) => ({
            ...existing,
            ...patch
        }));
        const service = makeService(readerOver([editionRow(ID_2027), editionRow(ID_2028)]));

        // Act
        const linked = await service.update(editor, ID_2027, { succeededByEventId: ID_2028 });
        const unlinked = await service.update(editor, ID_2027, { succeededByEventId: null });

        // Assert
        expectSuccess(linked);
        expect(linked.data?.succeededByEventId).toBe(ID_2028);
        expectSuccess(unlinked);
        expect(unlinked.data?.succeededByEventId).toBeNull();
    });

    it('attaches the published successor to a single read', async () => {
        // Arrange
        const event = createMockEvent({
            id: ID_2027,
            visibility: VisibilityEnum.PUBLIC,
            succeededByEventId: ID_2028
        });
        (modelMock.findOne as Mock).mockResolvedValue(event);
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(event);
        const service = makeService(readerOver([editionRow(ID_2028)]));

        // Act
        const result = await service.getBySlug(createActor(), event.slug);

        // Assert
        expectSuccess(result);
        expect(result.data).toMatchObject({ successor: { id: ID_2028, slug: 'fiesta-2028' } });
    });

    it('leaves the read untouched when the successor is unpublished', async () => {
        // Arrange
        const event = createMockEvent({
            id: ID_2027,
            visibility: VisibilityEnum.PUBLIC,
            succeededByEventId: ID_2028
        });
        (modelMock.findOne as Mock).mockResolvedValue(event);
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(event);
        const service = makeService(
            readerOver([editionRow(ID_2028, { visibility: VisibilityEnum.PRIVATE })])
        );

        // Act
        const result = await service.getBySlug(createActor(), event.slug);

        // Assert
        expectSuccess(result);
        expect(result.data).not.toHaveProperty('successor');
    });

    it('locks the chain, then validates, then writes, all in one transaction', async () => {
        // Arrange
        const log: unknown[][] = [];
        const existing = createMockEvent({ id: ID_2027 });
        (modelMock.findById as Mock).mockResolvedValue(existing);
        (modelMock.update as Mock).mockImplementation(async (_where, patch, tx) => {
            log.push(['update', tx]);
            return { ...existing, ...patch };
        });
        const service = makeService(readerOver([editionRow(ID_2027), editionRow(ID_2028)], log));

        // Act
        const result = await service.update(editor, ID_2027, { succeededByEventId: ID_2028 });

        // Assert: the rows were locked inside the transaction the write then used.
        expectSuccess(result);
        expect(log).toEqual([
            ['lock', [ID_2027, ID_2028], FAKE_SLUG_HISTORY_TX],
            ['update', FAKE_SLUG_HISTORY_TX]
        ]);
    });

    it('rejects a link that would exceed the depth cap with a typed 400', async () => {
        // Arrange: 2028 -> 2029 -> ... MAX links ahead.
        const existing = createMockEvent({ id: ID_2027 });
        (modelMock.findById as Mock).mockResolvedValue(existing);
        const ahead = Array.from({ length: EVENT_SUCCESSION_MAX_DEPTH + 1 }, (_, n) =>
            editionRow(`00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, {
                succeededByEventId:
                    n < EVENT_SUCCESSION_MAX_DEPTH
                        ? `00000000-0000-4000-9000-${String(n + 1).padStart(12, '0')}`
                        : null
            })
        );
        const service = makeService(readerOver([editionRow(ID_2027), ...ahead]));

        // Act
        const result = await service.update(editor, ID_2027, {
            succeededByEventId: ahead[0]?.id
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe(EventSuccessionErrorReason.TOO_DEEP);
        expect(modelMock.update).not.toHaveBeenCalled();
    });

    it('a create naming a too-deep successor returns the typed 400, it does not throw', async () => {
        // Arrange: the successor already heads MAX links. The create runs in its own
        // transaction, where the base throws refusals so the tx rolls back.
        const ahead = Array.from({ length: EVENT_SUCCESSION_MAX_DEPTH + 1 }, (_, n) =>
            editionRow(`00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, {
                succeededByEventId:
                    n < EVENT_SUCCESSION_MAX_DEPTH
                        ? `00000000-0000-4000-9000-${String(n + 1).padStart(12, '0')}`
                        : null
            })
        );
        const log: unknown[][] = [];
        const service = makeService(readerOver(ahead, log));
        const creator = createActor({
            permissions: [PermissionEnum.EVENT_CREATE, PermissionEnum.EVENT_UPDATE]
        });

        // Act
        const result = await service.create(creator, {
            ...createMockEventCreateInput(),
            succeededByEventId: ahead[0]?.id
        } as never);

        // Assert: a result, not a rejection; the chain was locked in the create's tx.
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe(EventSuccessionErrorReason.TOO_DEEP);
        expect(log[0]?.[2]).toBe(FAKE_SLUG_HISTORY_TX);
    });

    it('hard delete purges the predecessors, found before the FK unlinks them', async () => {
        // Arrange: A(2026) -> B(2027, soft-deleted) -> C(2028), and C is hard-deleted.
        const ID_2026 = '00000000-0000-4000-8000-000000002026';
        const doomed = createMockEvent({ id: ID_2028, slug: 'fiesta-2028' });
        (modelMock.findById as Mock).mockResolvedValue(doomed);
        (modelMock.hardDelete as Mock).mockResolvedValue(1);
        const service = makeService(
            readerOver([
                editionRow(ID_2026, { succeededByEventId: ID_2027 }),
                editionRow(ID_2027, {
                    succeededByEventId: ID_2028,
                    deletedAt: new Date('2026-01-01')
                })
            ])
        );
        const admin = createActor({ permissions: [PermissionEnum.EVENT_HARD_DELETE] });

        // Act
        const result = await service.hardDelete(admin, ID_2028);

        // Assert: A purged through the deleted B; B itself not; C purged as itself.
        expectSuccess(result);
        const purged = scheduleRevalidation.mock.calls.map(([arg]) => arg.id);
        expect(purged).toContain(ID_2026);
        expect(purged).toContain(ID_2028);
        expect(purged).not.toContain(ID_2027);
    });
});
