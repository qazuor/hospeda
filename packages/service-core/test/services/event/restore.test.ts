import { EventModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, it, vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent, getMockEventId } from '../../factories/eventFactory';
import { expectInternalError } from '../../helpers/assertions';
import {
    createLoggerMock,
    createTypedModelMock,
    makeEventMediaModelStub
} from '../../utils/modelMockFactory';
import { asMock } from '../../utils/test-utils';

/**
 * Test suite for EventService.restore
 */
describe('EventService.restore', () => {
    let service: EventService;
    let modelMock: EventModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const actorWithPerm = createActor({ permissions: [PermissionEnum.EVENT_RESTORE] });
    const _actorNoPerm = createActor();
    const eventId = getMockEventId('event-1');

    beforeEach(() => {
        modelMock = createTypedModelMock(EventModel, ['findById', 'restore']);
        loggerMock = createLoggerMock();
        service = new EventService({
            model: modelMock,
            logger: loggerMock,
            eventMediaModel: makeEventMediaModelStub() as never
        });
    });

    it('should return INTERNAL_ERROR if _beforeRestore throws', async () => {
        const deletedEvent = createMockEvent({ id: eventId, deletedAt: new Date() });
        asMock(modelMock.findById).mockResolvedValue(deletedEvent);
        vi.spyOn(
            service as unknown as { _beforeRestore: () => void },
            '_beforeRestore'
        ).mockRejectedValue(new Error('hook error'));
        const result = await service.restore(actorWithPerm, eventId);
        expectInternalError(result);
    });

    it('should return INTERNAL_ERROR if _afterRestore throws', async () => {
        const deletedEvent = createMockEvent({ id: eventId, deletedAt: new Date() });
        asMock(modelMock.findById).mockResolvedValue(deletedEvent);
        asMock(modelMock.restore).mockResolvedValue(1);
        vi.spyOn(
            service as unknown as { _afterRestore: () => void },
            '_afterRestore'
        ).mockRejectedValue(new Error('hook error'));
        const result = await service.restore(actorWithPerm, eventId);
        expectInternalError(result);
    });
});
