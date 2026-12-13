import type { SponsorshipPackageModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SponsorshipPackageService } from '../../../src/services/sponsorship/sponsorshipPackage.service';
import { createActor } from '../../factories/actorFactory';
import {
    createMockSponsorshipPackage,
    getMockSponsorshipPackageId
} from '../../factories/sponsorshipPackageFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

describe('SponsorshipPackageService.list', () => {
    let service: SponsorshipPackageService;
    let modelMock: ReturnType<typeof createModelMock>;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    let actor: ReturnType<typeof createActor>;

    beforeEach(() => {
        modelMock = createModelMock(['findAll']);
        loggerMock = createLoggerMock();
        service = new SponsorshipPackageService({
            logger: loggerMock,
            model: modelMock as unknown as SponsorshipPackageModel
        });
        actor = createActor({ permissions: [PermissionEnum.SPONSORSHIP_VIEW] });
        vi.clearAllMocks();
    });

    it('should list sponsorship packages as super admin', async () => {
        actor = createActor({
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum)
        });
        const items = [
            createMockSponsorshipPackage({ id: getMockSponsorshipPackageId('mock-id-1') })
        ];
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
