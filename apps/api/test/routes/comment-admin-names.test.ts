import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { nameAdminComments } from '../../src/routes/comment/admin/comment-admin.helpers';

const resolve = vi.hoisted(() => vi.fn());
vi.mock('@repo/service-core', () => ({ resolveEntityRefs: resolve }));

describe('nameAdminComments', () => {
    it('batches visible targets without resolving restricted events', async () => {
        resolve.mockResolvedValue({
            refFor: ({ type, id }: { type: string; id: string }) => ({
                type,
                id,
                status: 'deleted',
                name: 'Winter guide',
                context: []
            })
        });
        const result = await nameAdminComments({
            comments: [
                { entityType: 'POST', entityId: 'post-1', author: { displayName: 'María' } },
                { entityType: 'POST', entityId: 'post-2' },
                { entityType: 'EVENT', entityId: 'event-1' }
            ],
            permissions: [PermissionEnum.POST_VIEW_ALL]
        });
        expect(resolve).toHaveBeenCalledExactlyOnceWith({
            refs: [
                { type: 'post', id: 'post-1' },
                { type: 'post', id: 'post-2' }
            ]
        });
        expect(result[0]).toMatchObject({
            authorName: 'María',
            target: { name: 'Winter guide', status: 'deleted' }
        });
        expect(result[2]?.target).toMatchObject({ status: 'forbidden', name: null, context: [] });
    });
});
