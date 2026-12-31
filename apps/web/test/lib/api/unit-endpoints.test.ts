/**
 * @file unit-endpoints.test.ts
 * @description The requests of the units of a complex or hotel (HOS-55).
 */

import { UnitGroupCreateHttpBodySchema } from '@repo/schemas';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unitsApi } from '@/lib/api/unit-endpoints';

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ success: true, data: {} })
);
const ROOT = '/api/v1/protected/accommodations/acc-1';
const NEW_GROUP = UnitGroupCreateHttpBodySchema.parse({ name: 'Coral', unitCount: 6 });

beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockClear();
});

it.each([
    ['GET', '/units', undefined, () => unitsApi.list({ accommodationId: 'acc-1' })],
    [
        'PUT',
        '/unit-noun',
        { unitNoun: 'CABIN' },
        () => unitsApi.setNoun({ accommodationId: 'acc-1', unitNoun: 'CABIN' })
    ],
    [
        'PUT',
        '/unit-groups/order',
        { groupIds: ['b', 'a'] },
        () => unitsApi.reorderGroups({ accommodationId: 'acc-1', groupIds: ['b', 'a'] })
    ],
    [
        'POST',
        '/unit-groups',
        NEW_GROUP,
        () => unitsApi.createGroup({ accommodationId: 'acc-1', group: NEW_GROUP })
    ],
    [
        'PATCH',
        '/unit-groups/b',
        { price: null, version: 3 },
        () =>
            unitsApi.updateGroup({
                accommodationId: 'acc-1',
                groupId: 'b',
                changes: { price: null, version: 3 }
            })
    ],
    [
        'POST',
        '/units/visibility',
        { publish: ['a'], hide: [] },
        () => unitsApi.setVisibility({ accommodationId: 'acc-1', publish: ['a'] })
    ],
    [
        'PATCH',
        '/units/u',
        { name: 'Coral' },
        () =>
            unitsApi.updateUnit({
                accommodationId: 'acc-1',
                unitId: 'u',
                changes: { name: 'Coral' }
            })
    ],
    [
        'POST',
        '/unit-groups/b/units',
        { count: 1 },
        () => unitsApi.addUnits({ accommodationId: 'acc-1', groupId: 'b', count: 1 })
    ],
    [
        'DELETE',
        '/units/u',
        undefined,
        () => unitsApi.deleteUnit({ accommodationId: 'acc-1', unitId: 'u' })
    ],
    [
        'DELETE',
        '/units/u?occupancyToken=t0',
        undefined,
        () => unitsApi.deleteUnit({ accommodationId: 'acc-1', unitId: 'u', occupancyToken: 't0' })
    ],
    [
        'DELETE',
        '/units/u?keepGroup=true&occupancyToken=t0',
        undefined,
        () =>
            unitsApi.deleteUnit({
                accommodationId: 'acc-1',
                unitId: 'u',
                occupancyToken: 't0',
                keepGroup: true
            })
    ],
    [
        'GET',
        '/units/calendar-sync/status',
        undefined,
        () => unitsApi.listCalendars({ accommodationId: 'acc-1' })
    ]
] as const)('%s %s', async (method, path, body, call) => {
    expect(await call()).toMatchObject({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url).endsWith(`${ROOT}${path}`)).toBe(true);
    expect(init?.method ?? 'GET').toBe(method);
    expect(init?.body ? JSON.parse(String(init.body)) : undefined).toEqual(body);
});
