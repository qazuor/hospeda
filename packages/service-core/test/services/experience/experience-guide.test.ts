import { ExperienceGuideModel } from '@repo/db';
import { EXPERIENCE_GUIDE_CAP, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceGuideService } from '../../../src/services/experience/experience-guide.service';
import { type Actor, ServiceError } from '../../../src/types';
import { serviceLogger } from '../../../src/utils/service-logger';

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    withTransaction: vi.fn(async (operation) => operation({}))
}));

const actor: Actor = { id: '11000000-0000-4000-8000-000000000001', roles: [], permissions: [] };
const guideId = '14000000-0000-4000-8000-000000000001';
const model = new ExperienceGuideModel();
const gate = { enforce: vi.fn() };
const service = new ExperienceGuideService({ logger: serviceLogger }, gate, model);
const row = {
    id: guideId,
    ownerId: actor.id,
    name: 'Ana',
    photoUrl: null,
    photoPublicId: 'old-photo',
    languages: ['es'],
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: actor.id,
    updatedById: actor.id,
    deletedAt: null,
    deletedById: null
};

describe('Experience guide service', () => {
    const find = vi.spyOn(model, 'findOne');
    const count = vi.spyOn(model, 'countForOwner');
    const create = vi.spyOn(model, 'create');
    const update = vi.spyOn(model, 'update');
    const softDelete = vi.spyOn(model, 'softDelete');
    const published = vi.spyOn(model, 'listPublishedExperienceIds');

    beforeEach(() => {
        vi.resetAllMocks();
        vi.spyOn(model, 'lockOwner').mockResolvedValue(undefined);
        vi.spyOn(model, 'unassign').mockResolvedValue(undefined);
        create.mockResolvedValue(row);
        find.mockResolvedValue(row);
        published.mockResolvedValue(['exp-1']);
        softDelete.mockResolvedValue(1);
        update.mockResolvedValue({ ...row, photoPublicId: 'new-photo' });
    });

    it.each([
        ['patchOwn', () => service.patchOwn({ actor, guideId, data: { name: 'Bea' } })],
        ['deleteOwn', () => service.deleteOwn({ actor, guideId })],
        ['removePhoto', () => service.removePhoto({ actor, guideId })],
        ['assertCanEdit', () => service.assertCanEdit({ actor, guideId })]
    ])('%s answers 404 for a guide of somebody else', async (_name, run) => {
        // Arrange
        find.mockResolvedValue(null);

        // Act
        const result = await run();

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(find.mock.calls[0]?.[0]).toEqual({
            id: guideId,
            ownerId: actor.id,
            deletedAt: null
        });
        expect(update).not.toHaveBeenCalled();
        expect(softDelete).not.toHaveBeenCalled();
        expect(gate.enforce).not.toHaveBeenCalled();
    });

    it('refuses the guide above the team cap without writing', async () => {
        // Arrange
        count.mockResolvedValue(EXPERIENCE_GUIDE_CAP);

        // Act
        const result = await service.createOwn({
            actor,
            data: { name: 'Ana', languages: ['es'] }
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.LIMIT_REACHED);
        expect(create).not.toHaveBeenCalled();
    });

    it('does not create without the departures capability', async () => {
        // Arrange
        gate.enforce.mockRejectedValue(
            new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required')
        );

        // Act
        const result = await service.createOwn({
            actor,
            data: { name: 'Ana', languages: ['es'] }
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(create).not.toHaveBeenCalled();
    });

    it('deletes without a plan check and reports the pages and the photo left stale', async () => {
        // Act
        const result = await service.deleteOwn({ actor, guideId });

        // Assert
        expect(result.data).toEqual({
            deleted: true,
            experienceIds: ['exp-1'],
            stalePhotoPublicId: 'old-photo'
        });
        expect(gate.enforce).not.toHaveBeenCalled();
    });

    it('reports the replaced photo when a new one is stored', async () => {
        // Act
        const result = await service.setPhoto({
            actor,
            guideId,
            url: 'https://res.example.com/new.jpg',
            publicId: 'new-photo'
        });

        // Assert
        expect(result.data?.stalePhotoPublicId).toBe('old-photo');
    });
});
