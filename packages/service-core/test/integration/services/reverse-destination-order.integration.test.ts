import {
    attractions,
    destinations,
    pointsOfInterest,
    rDestinationAttraction,
    rDestinationPointOfInterest,
    setDb
} from '@repo/db';
import { DestinationTypeEnum, PermissionEnum, PointOfInterestTypeEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { AttractionService } from '../../../src/services/attraction/attraction.service';
import { PointOfInterestService } from '../../../src/services/point-of-interest/point-of-interest.service';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers';

describe('Reverse destination lookups', () => {
    afterAll(closeServiceTestPool);
    afterEach(() => setDb(getServiceTestDb()));

    it.each([
        'point of interest',
        'attraction'
    ] as const)('returns featured destinations first, then names ignoring case, for a %s', async (kind) => {
        await withServiceTestTransaction(async (tx) => {
            // The existence checks use the default client.
            setDb(tx);
            const entityId = crypto.randomUUID();
            const actor = { id: entityId, roles: [], permissions: Object.values(PermissionEnum) };
            const rows = [
                { name: 'Zeta', isFeatured: false },
                { name: 'Beta', isFeatured: false },
                { name: 'alfa', isFeatured: false },
                { name: 'Yankee', isFeatured: true },
                { name: 'Deleted', isFeatured: true, deletedAt: new Date() }
            ].map((row) => {
                const id = crypto.randomUUID();
                return {
                    ...row,
                    id,
                    slug: id,
                    path: `/${id}`,
                    level: 4,
                    destinationType: DestinationTypeEnum.CITY,
                    summary: 'Summary',
                    description: 'Description',
                    location: {}
                };
            });
            await tx.insert(destinations).values(rows);

            const page = { page: 1, pageSize: 20 };
            const result = await (kind === 'attraction'
                ? (async () => {
                      await tx
                          .insert(attractions)
                          .values({ id: entityId, slug: entityId, name: 'Attraction' });
                      await tx
                          .insert(rDestinationAttraction)
                          .values(
                              rows.map(({ id }) => ({ destinationId: id, attractionId: entityId }))
                          );
                      return new AttractionService({}).getDestinationsByAttraction(
                          actor,
                          { ...page, attractionId: entityId },
                          { tx }
                      );
                  })()
                : (async () => {
                      await tx.insert(pointsOfInterest).values({
                          id: entityId,
                          slug: entityId,
                          type: PointOfInterestTypeEnum.OTHER,
                          nameI18n: { es: 'Point', en: 'Point', pt: 'Point' }
                      });
                      await tx.insert(rDestinationPointOfInterest).values(
                          rows.map(({ id }) => ({
                              destinationId: id,
                              pointOfInterestId: entityId
                          }))
                      );
                      return new PointOfInterestService({}).getDestinationsByPointOfInterest(
                          actor,
                          { ...page, pointOfInterestId: entityId },
                          { tx }
                      );
                  })());

            expect(result.error).toBeUndefined();
            expect(result.data?.destinations.map(({ name }) => name)).toEqual([
                'Yankee',
                'alfa',
                'Beta',
                'Zeta'
            ]);
        });
    });
});
