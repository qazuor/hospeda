import { experienceModel, venueModel } from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListingDiscoveryService } from '../../../src/services/listing/listing-discovery.service';
import { PointOfInterestService } from '../../../src/services/point-of-interest/point-of-interest.service';
import type { Actor, ServiceConfig } from '../../../src/types';

const id = 'aaaaaaaa-0000-4000-8000-000000003043';
const destinationId = 'aaaaaaaa-0000-4000-8000-000000003044';
const service = new ListingDiscoveryService({} as ServiceConfig);
const actor = { id, permissions: [], roles: [] } as Actor;

afterEach(() => vi.restoreAllMocks());

describe.each([
    { vertical: 'venue', model: venueModel, pin: { location: { lat: '-32', long: '-58' } } },
    {
        vertical: 'experience',
        model: experienceModel,
        pin: { meetingPointLat: -32, meetingPointLong: -58 }
    }
] as const)('$vertical discovery service', ({ vertical, model, pin }) => {
    it('scopes recommendations to a public source and passes its destination and type', async () => {
        const source = vi
            .spyOn(model, 'findOne')
            .mockResolvedValue({ destinationId, type: 'TEST' } as never);
        const cards = vi.spyOn(model, 'findForDiscovery').mockResolvedValue([]);

        const result = await service.getSimilar({ vertical, params: { id } });

        expect(result).toEqual([]);
        expect(source).toHaveBeenCalledWith(
            { id, deletedAt: null, publicationStatus: PublicationStatusEnum.PUBLISHED },
            undefined
        );
        expect(cards).toHaveBeenCalledWith(
            { destinationId, source: { id, type: 'TEST' }, limit: 6 },
            undefined
        );
    });

    it('rejects an unknown source even if similarly rated listings exist', async () => {
        vi.spyOn(model, 'findOne').mockResolvedValue(null);
        const cards = vi.spyOn(model, 'findForDiscovery');

        await expect(service.getSimilar({ vertical, params: { id } })).rejects.toMatchObject({
            code: ServiceErrorCode.NOT_FOUND
        });

        expect(cards).not.toHaveBeenCalled();
    });

    it('ranks a destination without a source-type filter', async () => {
        const cards = vi.spyOn(model, 'findForDiscovery').mockResolvedValue([]);

        await service.getTopRatedByDestination({ vertical, params: { destinationId } });

        expect(cards).toHaveBeenCalledWith({ destinationId, limit: 10 }, undefined);
    });

    it('uses the public listing pin and forwards the radius cap to the POI ranker', async () => {
        const source = vi.spyOn(model, 'findOne').mockResolvedValue(pin as never);
        const pois = vi
            .spyOn(PointOfInterestService.prototype, 'getNearbyRanked')
            .mockResolvedValue({ data: [] });

        const result = await service.getNearbyPois({
            vertical,
            params: { slug: 'a-listing', radius: 3 },
            actor
        });

        expect(result).toEqual([]);
        expect(source).toHaveBeenCalledWith(
            {
                slug: 'a-listing',
                deletedAt: null,
                publicationStatus: PublicationStatusEnum.PUBLISHED
            },
            undefined
        );
        expect(pois).toHaveBeenCalledWith(
            { lat: -32, long: -58, limit: 8, radiusCapKm: 3 },
            actor,
            undefined
        );
    });

    it('does not query POIs for a missing or unlocated listing', async () => {
        vi.spyOn(model, 'findOne')
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({} as never);
        const pois = vi.spyOn(PointOfInterestService.prototype, 'getNearbyRanked');
        const args = { vertical, params: { slug: 'unlocated' }, actor };

        const results = [await service.getNearbyPois(args), await service.getNearbyPois(args)];

        expect(results).toEqual([[], []]);
        expect(pois).not.toHaveBeenCalled();
    });
});
