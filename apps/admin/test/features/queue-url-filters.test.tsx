import { expect, it } from 'vitest';
import { Route as Comments } from '@/routes/_authed/comments';
import { Route as FixRequests } from '@/routes/_authed/content/fix-requests';
import { Route as HostTrades } from '@/routes/_authed/platform/host-trades/moderation';

it('accepts the three pending-work deep links', () => {
    const comments = Comments.options.validateSearch;
    const fixes = FixRequests.options.validateSearch;
    const trades = HostTrades.options.validateSearch;
    if (
        typeof comments !== 'function' ||
        typeof fixes !== 'function' ||
        typeof trades !== 'function'
    ) {
        throw new Error('Missing queue search validators');
    }
    expect(
        comments({
            entityType: 'POST',
            moderationState: 'PENDING',
            __TSearchSchemaInput__: 'TSearchSchemaInput'
        })
    ).toMatchObject({
        entityType: 'POST',
        moderationState: 'PENDING',
        page: 1
    });
    expect(
        fixes({ ownerReported: 'yes', __TSearchSchemaInput__: 'TSearchSchemaInput' })
    ).toMatchObject({
        ownerReported: 'yes',
        page: 1
    });
    expect(trades({ estado: 'PENDING' })).toEqual({
        estado: 'PENDING'
    });
});
