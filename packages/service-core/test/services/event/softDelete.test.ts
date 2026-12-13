import { EventModel } from '@repo/db';
import { PermissionEnum, VisibilityEnum } from '@repo/schemas';
import { beforeEach, describe, it, type Mock, vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent } from '../../factories/eventFactory';
import { expectInternalError } from '../../helpers/assertions';
import {
    createLoggerMock,
    createTypedModelMock,
    makeEventMediaModelStub
} from '../../utils/modelMockFactory';

/**
 * Test suite for EventService.softDelete
 */
describe('EventService.softDelete', () => {
    let service: EventService;
    let modelMock: EventModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const actorWithPerm = createActor({ permissions: [PermissionEnum.EVENT_DELETE] });
    const _actorNoPerm = createActor();
    const existingEvent = createMockEvent({
        visibility: VisibilityEnum.PUBLIC,
        deletedAt: undefined
    });
    const eventId = existingEvent.id;

    beforeEach(() => {
        modelMock = createTypedModelMock(EventModel, ['findById', 'softDelete']);
        loggerMock = createLoggerMock();
        service = new EventService({
            model: modelMock,
            logger: loggerMock,
            eventMediaModel: makeEventMediaModelStub() as never
        });
    });

    it('should return INTERNAL_ERROR if _beforeSoftDelete throws', async () => {
        (modelMock.findById as Mock).mockResolvedValue(existingEvent);
        vi.spyOn(
            service as unknown as { _beforeSoftDelete: () => void },
            '_beforeSoftDelete'
        ).mockRejectedValue(new Error('hook error'));
        const result = await service.softDelete(actorWithPerm, eventId);
        expectInternalError(result);
    });

    it('should return INTERNAL_ERROR if _afterSoftDelete throws', async () => {
        (modelMock.findById as Mock).mockResolvedValue(existingEvent);
        (modelMock.softDelete as Mock).mockResolvedValue(1);
        vi.spyOn(
            service as unknown as { _afterSoftDelete: () => void },
            '_afterSoftDelete'
        ).mockRejectedValue(new Error('hook error'));
        const result = await service.softDelete(actorWithPerm, eventId);
        expectInternalError(result);
    });
});
