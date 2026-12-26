import { AttractionModel, DestinationModel, RDestinationAttractionModel } from '@repo/db';
import type { AttractionIdType } from '@repo/schemas';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceConfig } from '../../../src';
import { AttractionService } from '../../../src/services/attraction/attraction.service';
import { createActor } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';
import { asMock } from '../../utils/test-utils';

const attractionId = getMockId('feature', 'attr-1') as AttractionIdType;
const actorWithPerms = createActor({ permissions: [PermissionEnum.DESTINATION_VIEW_PRIVATE] });

const attraction = { id: attractionId, name: 'Test Attraction' };
const destination1 = { id: getMockId('destination', 'dest-1'), name: 'Alfa', isFeatured: false };
const destination2 = { id: getMockId('destination', 'dest-2'), name: 'Beta', isFeatured: false };
const relation1 = { destinationId: destination1.id, attractionId };
const relation2 = { destinationId: destination2.id, attractionId };

describe('AttractionService.getDestinationsByAttraction', () => {
    let service: AttractionService;
    let model: AttractionModel;
    let relatedModel: RDestinationAttractionModel;
    let destinationModel: DestinationModel;
    let ctx: ServiceConfig;

    beforeEach(() => {
        model = createTypedModelMock(AttractionModel, ['findOne']);
        relatedModel = createTypedModelMock(RDestinationAttractionModel, [
            'findAll',
            'findAllRows'
        ]);
        destinationModel = createTypedModelMock(DestinationModel, ['findAll', 'findByIds']);
        asMock(relatedModel.findAllRows).mockImplementation(
            async ({ where }: { where: Record<string, unknown> }) =>
                (await relatedModel.findAll(where))?.items ?? []
        );
        asMock(destinationModel.findByIds).mockImplementation(
            async (ids: readonly string[]) => (await destinationModel.findAll({ id: ids })).items
        );
        ctx = { logger: createLoggerMock() };
        service = new AttractionService(ctx, model, relatedModel, destinationModel);
        vi.clearAllMocks();
    });

    it('should return destinations for an attraction (success)', async () => {
        asMock(model.findOne).mockResolvedValue(attraction);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [relation1, relation2] });
        asMock(destinationModel.findAll).mockResolvedValue({ items: [destination1, destination2] });
        const result = await service.getDestinationsByAttraction(actorWithPerms, {
            attractionId,
            page: 1,
            pageSize: 10
        });
        expect(result.data?.destinations).toEqual([destination1, destination2]);
        expect(result.error).toBeUndefined();
    });

    it('returns more than 20 destinations without exposing deleted destinations', async () => {
        const live = Array.from({ length: 25 }, (_, index) => ({
            id: getMockId('destination', `large-${index}`),
            name: `Destination ${String(index).padStart(2, '0')}`,
            isFeatured: false,
            deletedAt: null
        }));
        const deleted = { id: getMockId('destination', 'large-deleted'), deletedAt: new Date() };
        const destinations = [...live, deleted];
        const links = destinations.map(({ id }) => ({ attractionId, destinationId: id }));
        asMock(model.findOne).mockResolvedValue(attraction);
        asMock(relatedModel.findAll).mockResolvedValue({ items: links.slice(0, 20) });
        asMock(destinationModel.findAll).mockResolvedValue({ items: live.slice(0, 20) });
        asMock(relatedModel.findAllRows).mockResolvedValue(links);
        asMock(destinationModel.findByIds).mockImplementation(async (ids: readonly string[]) =>
            destinations.filter(({ id }) => ids.includes(id))
        );
        const result = await service.getDestinationsByAttraction(actorWithPerms, {
            attractionId,
            page: 1,
            pageSize: 20
        });
        expect(result.data?.destinations).toEqual(live);
    });

    it('should return NOT_FOUND if attraction does not exist', async () => {
        asMock(model.findOne).mockResolvedValue(null);
        const result = await service.getDestinationsByAttraction(actorWithPerms, {
            attractionId,
            page: 1,
            pageSize: 10
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.data).toBeUndefined();
    });

    it('should return empty array if no relations exist', async () => {
        asMock(model.findOne).mockResolvedValue(attraction);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [] });
        asMock(destinationModel.findAll).mockResolvedValue({ items: [] });
        const result = await service.getDestinationsByAttraction(actorWithPerms, {
            attractionId,
            page: 1,
            pageSize: 10
        });
        expect(result.data?.destinations).toEqual([]);
        expect(result.error).toBeUndefined();
    });

    it('should return INTERNAL_ERROR if model throws', async () => {
        asMock(model.findOne).mockResolvedValue(attraction);
        asMock(relatedModel.findAll).mockRejectedValue(new Error('DB error'));
        const result = await service.getDestinationsByAttraction(actorWithPerms, {
            attractionId,
            page: 1,
            pageSize: 10
        });
        expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(result.data).toBeUndefined();
    });
});
