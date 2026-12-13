import { EventModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent } from '../../factories/eventFactory';
import { expectInternalError, expectSuccess } from '../../helpers/assertions';
import {
    createLoggerMock,
    createTypedModelMock,
    makeEventMediaModelStub
} from '../../utils/modelMockFactory';

/**
 * Test suite for EventService.list
 */
describe('EventService.list', () => {
    let service: EventService;
    let modelMock: EventModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const actorWithPerm = createActor({ permissions: [PermissionEnum.EVENT_SOFT_DELETE_VIEW] });
    const _actorNoPerm = createActor();
    const page = 1;
    const pageSize = 10;
    const paginatedResult = {
        items: [createMockEvent()],
        page,
        pageSize,
        total: 1
    };

    beforeEach(() => {
        modelMock = createTypedModelMock(EventModel, ['findAll']);
        loggerMock = createLoggerMock();
        service = new EventService({
            model: modelMock,
            logger: loggerMock,
            eventMediaModel: makeEventMediaModelStub() as never
        });
    });

    it('should return empty result if no events found', async () => {
        (modelMock.findAllWithRelations as Mock).mockResolvedValue({
            items: [],
            page,
            pageSize,
            total: 0
        });
        const result = await service.list(actorWithPerm, { page, pageSize });
        expectSuccess(result);
        expect(result.data?.items).toHaveLength(0);
    });

    it('should return INTERNAL_ERROR if _afterList throws', async () => {
        (modelMock.findAllWithRelations as Mock).mockResolvedValue(paginatedResult);
        vi.spyOn(service as unknown as { _afterList: () => void }, '_afterList').mockRejectedValue(
            new Error('hook error')
        );
        const result = await service.list(actorWithPerm, { page, pageSize });
        expectInternalError(result);
    });
});
