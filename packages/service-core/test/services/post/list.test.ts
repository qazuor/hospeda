import { PostModel } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { PostService } from '../../../src/services/post/post.service';
import { createActor } from '../../factories/actorFactory';
import { expectSuccess } from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createTypedModelMock, makePostMediaModelStub } from '../../utils/modelMockFactory';

describe('PostService.list', () => {
    let service: PostService;
    let modelMock: PostModel;
    let actor: ReturnType<typeof createActor>;

    beforeEach(() => {
        vi.clearAllMocks();
        modelMock = createTypedModelMock(PostModel, ['findAll']);
        service = createServiceTestInstance(
            PostService,
            modelMock,
            undefined,
            null,
            undefined,
            makePostMediaModelStub()
        );
        actor = createActor({ permissions: [], id: 'actor-id', roles: [RoleEnum.USER] });
    });

    it('should return UNAUTHORIZED for guest users without id (actor validation requires id)', async () => {
        const guestActor = createActor({
            permissions: [],
            id: undefined,
            roles: [RoleEnum.GUEST]
        });
        const result = await service.list(guestActor, { page: 1, pageSize: 20 });
        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe('UNAUTHORIZED');
        expect(modelMock.findAllWithRelations as Mock).not.toHaveBeenCalled();
    });

    it('should return an empty list if there are no posts', async () => {
        (modelMock.findAllWithRelations as Mock).mockResolvedValue({
            items: [],
            page: 1,
            pageSize: 20,
            total: 0
        });
        const result = await service.list(actor, { page: 1, pageSize: 20 });
        expectSuccess(result);
        expect(result.data).toBeDefined();
        expect(result.data?.items).toBeDefined();
        expect(result.data?.items).toHaveLength(0);
    });
});
