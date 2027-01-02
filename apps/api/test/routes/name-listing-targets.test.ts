import { PermissionEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { nameListingTargets } from '../../src/utils/name-listing-targets';

const resolve = vi.hoisted(() => vi.fn());
vi.mock('@repo/service-core', () => ({ resolveEntityRefs: resolve }));

it('names all readable listings in one batch without looking up restricted listings', async () => {
    resolve.mockResolvedValue({
        refFor: ({ type, id }: { type: string; id: string }) => ({
            type,
            id,
            status: 'ok',
            name: `Listing ${id}`,
            context: []
        })
    });
    const rows = [
        { type: 'venue', id: 'v1' },
        { type: 'venue', id: 'v2' },
        { type: 'experience', id: 'e1' }
    ] as const;
    const named = await nameListingTargets({
        rows,
        targetOf: (row) => row,
        permissions: [PermissionEnum.VENUE_VIEW_ALL]
    });
    expect(resolve).toHaveBeenCalledExactlyOnceWith({ refs: rows.slice(0, 2) });
    expect(named.map(({ target }) => [target.name, target.status])).toEqual([
        ['Listing v1', 'ok'],
        ['Listing v2', 'ok'],
        [null, 'forbidden']
    ]);
});
