import { EventModel } from '@repo/db';
import {
    EventSuccessionErrorReason,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import type {
    EventEditionRow,
    EventSuccessionReader
} from '../../../src/services/event/event.succession';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent } from '../../factories/eventFactory';
import { expectSuccess } from '../../helpers/assertions';
import { stubSlugHistory } from '../../helpers/slug-history-doubles';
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

const readerOver = (rows: readonly EventEditionRow[]): EventSuccessionReader => ({
    findEditions: async ({ ids }) => rows.filter((row) => ids.includes(row.id)),
    findPredecessors: async () => []
});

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
        modelMock = createTypedModelMock(EventModel, ['findById', 'update', 'findOne']);
    });

    afterEach(() => {
        vi.restoreAllMocks();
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
});
