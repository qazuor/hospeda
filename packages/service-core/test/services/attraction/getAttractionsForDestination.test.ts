import { AttractionModel, DestinationModel, RDestinationAttractionModel } from '@repo/db';
import type { AttractionIdType, DestinationIdType } from '@repo/schemas';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceConfig } from '../../../src';
import { AttractionService } from '../../../src/services/attraction/attraction.service';
import { createActor } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';
import { asMock } from '../../utils/test-utils';

const destinationId = getMockId('destination', 'dest-1') as DestinationIdType;
const actorWithPerms = createActor({ permissions: [PermissionEnum.DESTINATION_VIEW_PRIVATE] });

const destination = { id: destinationId };
const attraction1 = {
    id: getMockId('feature', 'attr-1') as AttractionIdType,
    name: 'Test Attraction 1'
};
const attraction2 = {
    id: getMockId('feature', 'attr-2') as AttractionIdType,
    name: 'Test Attraction 2'
};
const relation1 = { destinationId, attractionId: attraction1.id };
const relation2 = { destinationId, attractionId: attraction2.id };

describe('AttractionService.getAttractionsForDestination', () => {
    let service: AttractionService;
    let model: AttractionModel;
    let relatedModel: RDestinationAttractionModel;
    let destinationModel: DestinationModel;
    let ctx: ServiceConfig;

    beforeEach(() => {
        model = createTypedModelMock(AttractionModel, ['findAll', 'findOne', 'findByIds']);
        relatedModel = createTypedModelMock(RDestinationAttractionModel, [
            'findAll',
            'findAllRows'
        ]);
        asMock(model.findByIds).mockImplementation(
            async (ids: readonly string[]) => (await model.findAll({ id: ids })).items
        );
        asMock(relatedModel.findAllRows).mockImplementation(
            async ({ where }: { where: Record<string, unknown> }) =>
                (await relatedModel.findAll(where))?.items ?? []
        );
        destinationModel = createTypedModelMock(DestinationModel, ['findOne']);
        ctx = { logger: createLoggerMock() };
        service = new AttractionService(ctx, model, relatedModel, destinationModel);
        vi.clearAllMocks();
    });

    it('should return attractions for a destination (success)', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [relation1, relation2] });
        asMock(model.findAll).mockResolvedValue({ items: [attraction1, attraction2] });
        const result = await service.getAttractionsForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10
        });
        expect(result.data?.attractions).toEqual([attraction1, attraction2]);
        expect(result.error).toBeUndefined();
    });

    it('should return NOT_FOUND if destination does not exist', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(null);
        const result = await service.getAttractionsForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.data).toBeUndefined();
    });

    it('should return empty array if no relations exist', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [] });
        asMock(model.findAll).mockResolvedValue({ items: [] });
        const result = await service.getAttractionsForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10
        });
        expect(result.data?.attractions).toEqual([]);
        expect(result.error).toBeUndefined();
    });

    it('returns all 25 attractions in descending weight order', async () => {
        const attractions = Array.from({ length: 25 }, (_, displayWeight) => ({
            ...attraction1,
            id: getMockId('feature', `large-${displayWeight}`),
            displayWeight
        }));
        const links = attractions.map(({ id }) => ({ destinationId, attractionId: id }));
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: links.slice(0, 20) });
        asMock(model.findAll).mockResolvedValue({ items: attractions.slice(0, 20) });
        asMock(relatedModel.findAllRows).mockResolvedValue(links);
        asMock(model.findByIds).mockImplementation(async (ids: readonly string[]) =>
            attractions.filter(({ id }) => ids.includes(id))
        );
        const result = await service.getAttractionsForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 20
        });
        expect(result.data?.attractions).toEqual([...attractions].reverse());
    });

    it('should return attractions sorted by displayWeight DESC', async () => {
        const attractionLow = {
            id: getMockId('feature', 'attr-low') as AttractionIdType,
            name: 'Low Weight',
            displayWeight: 10
        };
        const attractionMid = {
            id: getMockId('feature', 'attr-mid') as AttractionIdType,
            name: 'Mid Weight',
            displayWeight: 50
        };
        const attractionHigh = {
            id: getMockId('feature', 'attr-high') as AttractionIdType,
            name: 'High Weight',
            displayWeight: 90
        };
        const relLow = { destinationId, attractionId: attractionLow.id };
        const relMid = { destinationId, attractionId: attractionMid.id };
        const relHigh = { destinationId, attractionId: attractionHigh.id };

        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [relMid, relLow, relHigh] });
        // Return in random order - service should sort them
        asMock(model.findAll).mockResolvedValue({
            items: [attractionMid, attractionLow, attractionHigh]
        });

        const result = await service.getAttractionsForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10
        });

        const attractions = result.data?.attractions;
        expect(attractions).toHaveLength(3);
        expect(attractions?.[0]?.displayWeight).toBe(90);
        expect(attractions?.[1]?.displayWeight).toBe(50);
        expect(attractions?.[2]?.displayWeight).toBe(10);
    });

    it('should handle attractions with undefined displayWeight using default of 50', async () => {
        const attractionNoWeight = {
            id: getMockId('feature', 'attr-no') as AttractionIdType,
            name: 'No Weight'
        };
        const attractionHigh = {
            id: getMockId('feature', 'attr-high2') as AttractionIdType,
            name: 'High Weight',
            displayWeight: 90
        };
        const relNo = { destinationId, attractionId: attractionNoWeight.id };
        const relHigh = { destinationId, attractionId: attractionHigh.id };

        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [relNo, relHigh] });
        asMock(model.findAll).mockResolvedValue({
            items: [attractionNoWeight, attractionHigh]
        });

        const result = await service.getAttractionsForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10
        });

        expect(result.data?.attractions).toHaveLength(2);
        // High weight (90) should be first, undefined defaults to 50
        expect(result.data?.attractions?.[0]?.displayWeight).toBe(90);
    });

    it('should return INTERNAL_ERROR if model throws', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockRejectedValue(new Error('DB error'));
        const result = await service.getAttractionsForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10
        });
        expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(result.data).toBeUndefined();
    });
});
