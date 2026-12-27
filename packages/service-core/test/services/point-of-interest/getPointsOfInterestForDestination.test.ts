import { DestinationModel, PointOfInterestModel, RDestinationPointOfInterestModel } from '@repo/db';
import type { DestinationIdType, PointOfInterestIdType } from '@repo/schemas';
import { PointOfInterestDestinationRelationEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceConfig } from '../../../src';
import { PointOfInterestService } from '../../../src/services/point-of-interest/point-of-interest.service';
import { createActor } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';
import { asMock } from '../../utils/test-utils';

const destinationId = getMockId('destination', 'dest-1') as DestinationIdType;
const actorWithPerms = createActor({ permissions: [] });

const destination = { id: destinationId };
const poi1 = {
    id: getMockId('pointOfInterest', 'poi-1') as PointOfInterestIdType,
    slug: 'test-poi-1'
};
const poi2 = {
    id: getMockId('pointOfInterest', 'poi-2') as PointOfInterestIdType,
    slug: 'test-poi-2'
};
const relation1 = {
    destinationId,
    pointOfInterestId: poi1.id,
    relation: PointOfInterestDestinationRelationEnum.PRIMARY
};
const relation2 = {
    destinationId,
    pointOfInterestId: poi2.id,
    relation: PointOfInterestDestinationRelationEnum.PRIMARY
};

describe('PointOfInterestService.getPointsOfInterestForDestination', () => {
    let service: PointOfInterestService;
    let model: PointOfInterestModel;
    let relatedModel: RDestinationPointOfInterestModel;
    let destinationModel: DestinationModel;
    let ctx: ServiceConfig;

    beforeEach(() => {
        model = createTypedModelMock(PointOfInterestModel, ['findAll', 'findOne', 'findByIds']);
        relatedModel = createTypedModelMock(RDestinationPointOfInterestModel, [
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
        service = new PointOfInterestService(ctx, model, relatedModel, destinationModel);
        vi.clearAllMocks();
    });

    it('should return points of interest for a destination (success)', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [relation1, relation2] });
        asMock(model.findAll).mockResolvedValue({ items: [poi1, poi2] });
        const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        });
        expect(result.data?.pointsOfInterest).toEqual([
            { ...poi1, relation: PointOfInterestDestinationRelationEnum.PRIMARY },
            { ...poi2, relation: PointOfInterestDestinationRelationEnum.PRIMARY }
        ]);
        expect(result.error).toBeUndefined();
    });

    it('returns all 57 points ordered by weight, keeping NEARBY beyond the first 20', async () => {
        const points = Array.from({ length: 57 }, (_, displayWeight) => ({
            ...poi1,
            id: getMockId('pointOfInterest', `large-poi-${displayWeight}`),
            displayWeight
        }));
        const links = points.map(({ id }, index) => ({
            ...relation1,
            pointOfInterestId: id,
            relation:
                index === 56 ? PointOfInterestDestinationRelationEnum.NEARBY : relation1.relation
        }));
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: links.slice(0, 20) });
        asMock(model.findAll).mockResolvedValue({ items: points.slice(0, 20) });
        asMock(relatedModel.findAllRows).mockResolvedValue(links);
        asMock(model.findByIds).mockImplementation(async (ids: readonly string[]) =>
            points.filter(({ id }) => ids.includes(id))
        );
        const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
            destinationId,
            relation: 'ALL',
            page: 1,
            pageSize: 20
        });
        expect(
            result.data?.pointsOfInterest.find(({ id }) => id === points[56]?.id)?.relation
        ).toBe(PointOfInterestDestinationRelationEnum.NEARBY);
        expect(result.data?.pointsOfInterest.map(({ displayWeight }) => displayWeight)).toEqual(
            points.map(({ displayWeight }) => displayWeight).reverse()
        );
    });

    it('should return NOT_FOUND if destination does not exist', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(null);
        const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.data).toBeUndefined();
    });

    it('should return empty array if no relations exist', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [] });
        asMock(model.findAll).mockResolvedValue({ items: [] });
        const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        });
        expect(result.data?.pointsOfInterest).toEqual([]);
        expect(result.error).toBeUndefined();
    });

    it('should return points of interest sorted by displayWeight DESC', async () => {
        const poiLow = {
            id: getMockId('pointOfInterest', 'poi-low') as PointOfInterestIdType,
            displayWeight: 10
        };
        const poiMid = {
            id: getMockId('pointOfInterest', 'poi-mid') as PointOfInterestIdType,
            displayWeight: 50
        };
        const poiHigh = {
            id: getMockId('pointOfInterest', 'poi-high') as PointOfInterestIdType,
            displayWeight: 90
        };
        const relLow = {
            destinationId,
            pointOfInterestId: poiLow.id,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        };
        const relMid = {
            destinationId,
            pointOfInterestId: poiMid.id,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        };
        const relHigh = {
            destinationId,
            pointOfInterestId: poiHigh.id,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        };

        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockResolvedValue({ items: [relMid, relLow, relHigh] });
        asMock(model.findAll).mockResolvedValue({ items: [poiMid, poiLow, poiHigh] });

        const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        });

        const items = result.data?.pointsOfInterest;
        expect(items).toHaveLength(3);
        expect(items?.[0]?.displayWeight).toBe(90);
        expect(items?.[1]?.displayWeight).toBe(50);
        expect(items?.[2]?.displayWeight).toBe(10);
    });

    it('should return INTERNAL_ERROR if model throws', async () => {
        asMock(destinationModel.findOne).mockResolvedValue(destination);
        asMock(relatedModel.findAll).mockRejectedValue(new Error('DB error'));
        const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
            destinationId,
            page: 1,
            pageSize: 10,
            relation: PointOfInterestDestinationRelationEnum.PRIMARY
        });
        expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(result.data).toBeUndefined();
    });

    // HOS-140 — 3-value relation filter contract (AC-4, AC-6)
    describe('relation filter (HOS-140)', () => {
        it('AC-6: filters by relation PRIMARY when relation is the default (behavior-preserving no-op)', async () => {
            asMock(destinationModel.findOne).mockResolvedValue(destination);
            asMock(relatedModel.findAll).mockResolvedValue({ items: [relation1, relation2] });
            asMock(model.findAll).mockResolvedValue({ items: [poi1, poi2] });

            const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
                destinationId,
                page: 1,
                pageSize: 10,
                relation: PointOfInterestDestinationRelationEnum.PRIMARY
            });

            expect(relatedModel.findAll).toHaveBeenCalledWith({
                destinationId,
                relation: PointOfInterestDestinationRelationEnum.PRIMARY
            });
            // AC-4: every entry carries its (here, uniformly PRIMARY) relation.
            expect(result.data?.pointsOfInterest).toEqual([
                { ...poi1, relation: PointOfInterestDestinationRelationEnum.PRIMARY },
                { ...poi2, relation: PointOfInterestDestinationRelationEnum.PRIMARY }
            ]);
        });

        it('AC-4: filters by relation NEARBY when explicitly requested, and each entry carries relation NEARBY', async () => {
            const nearbyRelation1 = {
                destinationId,
                pointOfInterestId: poi1.id,
                relation: PointOfInterestDestinationRelationEnum.NEARBY
            };
            asMock(destinationModel.findOne).mockResolvedValue(destination);
            asMock(relatedModel.findAll).mockResolvedValue({ items: [nearbyRelation1] });
            asMock(model.findAll).mockResolvedValue({ items: [poi1] });

            const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
                destinationId,
                page: 1,
                pageSize: 10,
                relation: PointOfInterestDestinationRelationEnum.NEARBY
            });

            expect(relatedModel.findAll).toHaveBeenCalledWith({
                destinationId,
                relation: PointOfInterestDestinationRelationEnum.NEARBY
            });
            expect(result.data?.pointsOfInterest).toEqual([
                { ...poi1, relation: PointOfInterestDestinationRelationEnum.NEARBY }
            ]);
        });

        it('AC-4: drops the relation filter entirely when relation: ALL is requested, and each entry carries its own matching relation', async () => {
            const nearbyRelation2 = {
                destinationId,
                pointOfInterestId: poi2.id,
                relation: PointOfInterestDestinationRelationEnum.NEARBY
            };
            asMock(destinationModel.findOne).mockResolvedValue(destination);
            // Mixed PRIMARY (relation1) and NEARBY (nearbyRelation2) join rows.
            asMock(relatedModel.findAll).mockResolvedValue({
                items: [relation1, nearbyRelation2]
            });
            asMock(model.findAll).mockResolvedValue({ items: [poi1, poi2] });

            const result = await service.getPointsOfInterestForDestination(actorWithPerms, {
                destinationId,
                page: 1,
                pageSize: 10,
                relation: 'ALL'
            });

            expect(relatedModel.findAll).toHaveBeenCalledWith({ destinationId });
            expect(result.data?.pointsOfInterest).toEqual([
                { ...poi1, relation: PointOfInterestDestinationRelationEnum.PRIMARY },
                { ...poi2, relation: PointOfInterestDestinationRelationEnum.NEARBY }
            ]);
        });

        it('AC-6: filters by relation PRIMARY when relation is OMITTED from the raw input (Zod default fires)', async () => {
            asMock(destinationModel.findOne).mockResolvedValue(destination);
            asMock(relatedModel.findAll).mockResolvedValue({ items: [relation1, relation2] });
            asMock(model.findAll).mockResolvedValue({ items: [poi1, poi2] });

            // Simulates a raw (untyped) caller — e.g. an HTTP query string —
            // that never set `relation`. The Zod schema's
            // `.default(PointOfInterestDestinationRelationEnum.PRIMARY)` must
            // fill it in at validation time (runWithLoggingAndValidation),
            // preserving the pre-HOS-140 PRIMARY-only filtering behavior.
            const rawInput = { destinationId, page: 1, pageSize: 10 } as unknown as Parameters<
                typeof service.getPointsOfInterestForDestination
            >[1];
            await service.getPointsOfInterestForDestination(actorWithPerms, rawInput);

            expect(relatedModel.findAll).toHaveBeenCalledWith({
                destinationId,
                relation: PointOfInterestDestinationRelationEnum.PRIMARY
            });
        });
    });
});
