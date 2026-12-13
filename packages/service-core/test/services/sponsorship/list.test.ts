import type { SponsorshipModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SponsorshipService } from '../../../src/services/sponsorship/sponsorship.service';
import { createActor } from '../../factories/actorFactory';
import { createMockSponsorship, getMockSponsorshipId } from '../../factories/sponsorshipFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

describe('SponsorshipService.list', () => {
    let service: SponsorshipService;
    let modelMock: ReturnType<typeof createModelMock>;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    let actor: ReturnType<typeof createActor>;

    beforeEach(() => {
        modelMock = createModelMock(['findAll']);
        loggerMock = createLoggerMock();
        service = new SponsorshipService({
            logger: loggerMock,
            model: modelMock as unknown as SponsorshipModel
        });
        // Actor with VIEW_ANY can list all sponsorships
        actor = createActor({ permissions: [PermissionEnum.SPONSORSHIP_VIEW_ANY] });
        vi.clearAllMocks();
    });

    it('should list sponsorships when actor has VIEW_OWN permission', async () => {
        const ownActor = createActor({ permissions: [PermissionEnum.SPONSORSHIP_VIEW_OWN] });
        const items = [createMockSponsorship({ id: getMockSponsorshipId('mock-id-1') })];
        modelMock.findAllWithRelations.mockResolvedValue({
            items,
            total: 1,
            page: 1,
            pageSize: 10
        });
        const result = await service.list(ownActor, {});
        expect(result.data).toBeDefined();
        expect(result.data?.items).toBeDefined();
        expect(result.error).toBeUndefined();
    });

    it('should list sponsorships as super admin with all permissions', async () => {
        actor = createActor({
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum)
        });
        const items = [createMockSponsorship({ id: getMockSponsorshipId('mock-id-1') })];
        modelMock.findAllWithRelations.mockResolvedValue({
            items,
            total: 1,
            page: 1,
            pageSize: 10
        });
        const result = await service.list(actor, {});
        expect(result.data).toBeDefined();
        expect(result.data?.items).toHaveLength(1);
        expect(result.error).toBeUndefined();
    });
});
