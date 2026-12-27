import { EventModel } from '@repo/db';
import {
    DestinationTypeEnum,
    EventPublicSchema,
    ModerationStatusEnum,
    PermissionEnum,
    VisibilityEnum
} from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import { createActor } from '../../factories/actorFactory';
import { createMockEvent } from '../../factories/eventFactory';
import { getMockId } from '../../factories/utilsFactory';
import {
    expectForbiddenError,
    expectInternalError,
    expectNotFoundError,
    expectSuccess
} from '../../helpers/assertions';
import {
    createLoggerMock,
    createTypedModelMock,
    makeEventMediaModelStub
} from '../../utils/modelMockFactory';

/**
 * Test suite for EventService.getBySlug
 */
describe('EventService.getBySlug', () => {
    let service: EventService;
    let modelMock: EventModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const actor = createActor();
    const actorWithPrivate = createActor({ permissions: [PermissionEnum.EVENT_VIEW_PRIVATE] });
    const slug = 'fiesta-nacional';

    beforeEach(() => {
        modelMock = createTypedModelMock(EventModel, ['findOne']);
        loggerMock = createLoggerMock();
        service = new EventService({
            model: modelMock,
            logger: loggerMock,
            eventMediaModel: makeEventMediaModelStub() as never
        });
    });

    it('should return a public event (success)', async () => {
        const publicEvent = createMockEvent({ slug, visibility: VisibilityEnum.PUBLIC });
        (modelMock.findOne as Mock).mockResolvedValue(publicEvent);
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(publicEvent);
        const result = await service.getBySlug(actor, slug);
        expectSuccess(result);
        expect(result.data).toMatchObject(publicEvent);
    });

    it('exposes the joined city through the public detail response schema', async () => {
        const destination = {
            id: '26e92382-d8ae-5c91-9e5c-210ff0d3f3e3',
            name: 'Concepción del Uruguay',
            slug: 'concepcion-del-uruguay',
            summary: 'Ciudad de Entre Ríos',
            destinationType: DestinationTypeEnum.CITY,
            level: 4,
            pathIds: '/26e92382-d8ae-5c91-9e5c-210ff0d3f3e3',
            path: '/argentina/litoral/entre-rios/uruguay/concepcion-del-uruguay'
        };
        const location = {
            id: '85a8b382-36a4-4c8e-b2a7-32caee61d0af',
            slug: 'predio-multieventos-cdu',
            destinationId: destination.id,
            placeName: 'Predio Multieventos'
        };
        const event = createMockEvent({ slug, visibility: VisibilityEnum.PUBLIC });
        const findWithRelations = vi.mocked(modelMock.findOneWithRelations);
        findWithRelations.mockImplementation(async (_where, relations) => ({
            ...event,
            location: {
                ...location,
                ...(typeof relations.location === 'object' &&
                    relations.location.destination === true && { destination })
            }
        }));

        const result = await service.getBySlug(actor, slug);
        expectSuccess(result);
        const payload = EventPublicSchema.parse(result.data);

        expect(payload.location?.cityDestination).toStrictEqual(destination);
        expect(payload.location).not.toHaveProperty('destination');
    });

    it('should return a private event if actor has EVENT_VIEW_PRIVATE', async () => {
        const privateEvent = createMockEvent({ slug, visibility: VisibilityEnum.PRIVATE });
        (modelMock.findOne as Mock).mockResolvedValue(privateEvent);
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(privateEvent);
        const result = await service.getBySlug(actorWithPrivate, slug);
        expectSuccess(result);
        expect(result.data).toMatchObject(privateEvent);
    });

    it('should return FORBIDDEN if actor lacks permission for private event', async () => {
        const privateEvent = createMockEvent({
            slug,
            visibility: VisibilityEnum.PRIVATE,
            moderationState: ModerationStatusEnum.APPROVED
        });
        (modelMock.findOne as Mock).mockResolvedValue(privateEvent);
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(privateEvent);
        const result = await service.getBySlug(
            createActor({ id: getMockId('user', 'not-the-author') as never }),
            slug
        );
        expectForbiddenError(result);
    });

    it('should return NOT_FOUND if event does not exist', async () => {
        (modelMock.findOne as Mock).mockResolvedValue(null);
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(null);
        const result = await service.getBySlug(actor, slug);
        expectNotFoundError(result);
    });

    it('should return INTERNAL_ERROR if model.findOne throws', async () => {
        (modelMock.findOne as Mock).mockRejectedValue(new Error('DB error'));
        (modelMock.findOneWithRelations as Mock).mockRejectedValue(new Error('DB error'));
        const result = await service.getBySlug(actor, slug);
        expectInternalError(result);
    });

    it('should return INTERNAL_ERROR if _afterGetByField throws', async () => {
        const publicEvent = createMockEvent({ slug, visibility: VisibilityEnum.PUBLIC });
        (modelMock.findOne as Mock).mockResolvedValue(publicEvent);
        (modelMock.findOneWithRelations as Mock).mockResolvedValue(publicEvent);
        vi.spyOn(
            service as unknown as { _afterGetByField: () => void },
            '_afterGetByField'
        ).mockRejectedValue(new Error('hook error'));
        const result = await service.getBySlug(actor, slug);
        expectInternalError(result);
    });
});
