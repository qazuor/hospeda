import type { PostSponsorModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PostSponsorService } from '../../../src/services/postSponsor/postSponsor.service';
import { createActor } from '../../factories/actorFactory';
import { createMockPostSponsor, getMockPostSponsorId } from '../../factories/postSponsorFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

// Tipo auxiliar para mocks de paginación
interface PaginatedMock<T> {
    items: T[];
    total: number;
    page: number;
    pageSize: number;
}

describe('PostSponsorService.list', () => {
    let service: PostSponsorService;
    let modelMock: ReturnType<typeof createModelMock>;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    let actor: ReturnType<typeof createActor>;

    beforeEach(() => {
        modelMock = createModelMock(['findAll']);
        loggerMock = createLoggerMock();
        service = new PostSponsorService(
            { logger: loggerMock },
            modelMock as unknown as PostSponsorModel
        );
        actor = createActor({ permissions: [PermissionEnum.POST_SPONSOR_MANAGE] });
        vi.clearAllMocks();
    });

    it('should list post sponsors as super admin', async () => {
        actor = createActor({
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum)
        });
        const items = [createMockPostSponsor({ id: getMockPostSponsorId('mock-id-1') })];
        modelMock.findAll.mockResolvedValue({ items, total: 1, page: 1, pageSize: 10 });
        const result = await service.list(actor, {});
        expect(result.data).toBeDefined();
        expect(result.data?.items).toHaveLength(1);
        expect(result.error).toBeUndefined();
    });

    it('should handle empty input (default pagination)', async () => {
        const items = [createMockPostSponsor({ id: getMockPostSponsorId('mock-id-1') })];
        modelMock.findAll.mockResolvedValue({
            items,
            total: 1,
            page: 1,
            pageSize: 20
        } as PaginatedMock<ReturnType<typeof createMockPostSponsor>>);
        const result = await service.list(actor);
        expect(result.data).toBeDefined();
        expect(result.data?.items).toHaveLength(1);
        expect((result.data as PaginatedMock<ReturnType<typeof createMockPostSponsor>>).page).toBe(
            1
        );
        expect(
            (result.data as PaginatedMock<ReturnType<typeof createMockPostSponsor>>).pageSize
        ).toBe(20);
        expect(result.error).toBeUndefined();
    });
});
