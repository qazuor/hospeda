/**
 * HOS-3169: the public destination reads serve only destinations the public
 * can see (APPROVED + PUBLIC + ACTIVE, not deleted, and no hidden ancestor).
 *
 * - Detail (`getById` / `getBySlug`, through `_canView`): a row with ancestors
 *   is also checked against the "no hidden ancestor" predicate, for an actor
 *   without a destination view permission; staff skip it.
 * - Public hierarchy (`getPublicChildren` / `getPublicDescendants` /
 *   `getPublicAncestors`): a non-public destination answers NOT_FOUND before
 *   the hierarchy is read, and the model is asked for public rows only.
 * - The admin hierarchy methods are untouched (no `publicOnly`).
 *
 * The SQL itself is covered by the API integration test
 * `apps/api/test/integration/destination/public-hidden-reads.test.ts`.
 */
import type { DestinationModel } from '@repo/db';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { DestinationService } from '../../../src/services/destination/destination.service';
import { createActor } from '../../factories/actorFactory';
import { DestinationFactoryBuilder } from '../../factories/destinationFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

const PROVINCE_ID = '11111111-1111-4111-8111-111111111111';
const DEPARTMENT_ID = '22222222-2222-4222-8222-222222222222';
const CITY_ID = '33333333-3333-4333-8333-333333333333';

const cityUnderDepartment = () =>
    new DestinationFactoryBuilder()
        .with({ id: CITY_ID, slug: 'city', pathIds: `${PROVINCE_ID}/${DEPARTMENT_ID}` })
        .build();

const isPublicAncestry = (condition: unknown) =>
    new PgDialect().sqlToQuery(condition as SQL).sql.includes('"ancestry_destination"');

describe('DestinationService public reads (HOS-3169)', () => {
    let service: DestinationService;
    let model: ReturnType<typeof createModelMock>;
    const guest = createActor({ permissions: [] });

    beforeEach(() => {
        model = createModelMock();
        model.count = vi.fn().mockResolvedValue(1);
        model.findChildren = vi.fn().mockResolvedValue([]);
        model.findDescendants = vi.fn().mockResolvedValue([]);
        model.findAncestors = vi.fn().mockResolvedValue([]);
        model.getAttractionsMap = vi.fn().mockResolvedValue(new Map());
        model.getPointsOfInterestMap = vi.fn().mockResolvedValue(new Map());
        service = new DestinationService(
            { logger: createLoggerMock() },
            model as unknown as DestinationModel
        );
    });

    describe('detail of a city with ancestors', () => {
        it('answers NOT_FOUND to a guest when an ancestor is hidden', async () => {
            // Arrange: the city row itself is public; the ancestry check fails.
            model.findOne = vi.fn().mockResolvedValue(cityUnderDepartment());
            model.count = vi.fn().mockResolvedValue(0);

            // Act
            const result = await service.getById(guest, CITY_ID);

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            const [where, options] = (model.count as Mock).mock.calls[0] ?? [];
            expect(where).toEqual({ id: CITY_ID });
            expect(options.additionalConditions.some(isPublicAncestry)).toBe(true);
        });

        it('serves the city to a guest when every ancestor is public', async () => {
            // Arrange
            model.findOne = vi.fn().mockResolvedValue(cityUnderDepartment());

            // Act
            const result = await service.getBySlug(guest, 'city');

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data?.id).toBe(CITY_ID);
        });

        it('skips the ancestry check for staff, who read hidden subtrees', async () => {
            // Arrange
            model.findOne = vi.fn().mockResolvedValue(cityUnderDepartment());
            model.count = vi.fn().mockResolvedValue(0);
            const staff = createActor({ permissions: [PermissionEnum.DESTINATION_VIEW_ALL] });

            // Act
            const result = await service.getById(staff, CITY_ID);

            // Assert
            expect(result.error).toBeUndefined();
            expect(model.count).not.toHaveBeenCalled();
        });
    });

    describe.each([
        { method: 'getPublicChildren', modelMethod: 'findChildren' },
        { method: 'getPublicDescendants', modelMethod: 'findDescendants' },
        { method: 'getPublicAncestors', modelMethod: 'findAncestors' }
    ] as const)('$method', ({ method, modelMethod }) => {
        it('answers NOT_FOUND and reads no hierarchy for a non-public destination', async () => {
            // Arrange
            model.count = vi.fn().mockResolvedValue(0);

            // Act
            const result = await service[method](guest, { destinationId: DEPARTMENT_ID });

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(model[modelMethod]).not.toHaveBeenCalled();
            const [where, options] = (model.count as Mock).mock.calls[0] ?? [];
            expect(where).toEqual({ id: DEPARTMENT_ID });
            expect(options.additionalConditions.some(isPublicAncestry)).toBe(true);
        });

        it('reads the hierarchy of a public destination', async () => {
            // Act
            const result = await service[method](guest, { destinationId: DEPARTMENT_ID });

            // Assert
            expect(result.error).toBeUndefined();
            expect(model[modelMethod]).toHaveBeenCalledTimes(1);
        });
    });

    it('getPublicChildren asks the model for public children only', async () => {
        // Act
        await service.getPublicChildren(guest, { destinationId: DEPARTMENT_ID });

        // Assert
        expect(model.findChildren).toHaveBeenCalledWith(DEPARTMENT_ID, undefined, {
            publicOnly: true
        });
    });

    it('getPublicDescendants asks the model for public descendants only', async () => {
        // Act
        await service.getPublicDescendants(guest, { destinationId: DEPARTMENT_ID, maxDepth: 2 });

        // Assert
        expect(model.findDescendants).toHaveBeenCalledWith(
            DEPARTMENT_ID,
            expect.objectContaining({ maxDepth: 2, publicOnly: true }),
            undefined
        );
    });

    it('the admin getChildren / getDescendants keep reading every state', async () => {
        // Arrange
        model.findOne = vi.fn().mockResolvedValue({ id: DEPARTMENT_ID });
        const admin = createActor({ permissions: [PermissionEnum.DESTINATION_VIEW_ALL] });

        // Act
        await service.getChildren(admin, { destinationId: DEPARTMENT_ID });
        await service.getDescendants(admin, { destinationId: DEPARTMENT_ID });

        // Assert
        expect(model.findChildren).toHaveBeenCalledWith(DEPARTMENT_ID, undefined);
        expect((model.findDescendants as Mock).mock.calls[0]?.[1]).not.toHaveProperty('publicOnly');
        expect(model.count).not.toHaveBeenCalled();
    });
});
