/**
 * @file unit-endpoints.test.ts
 * @description The requests of the unit list of a complex or hotel (HOS-55, U7.5).
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unitsApi } from '@/lib/api/unit-endpoints';

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ success: true, data: {} })
);
const ROOT = '/api/v1/protected/accommodations/acc-1';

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
        '/units/visibility',
        { publish: ['a'], hide: [] },
        () => unitsApi.setVisibility({ accommodationId: 'acc-1', publish: ['a'] })
    ]
] as const)('%s %s', async (method, path, body, call) => {
    expect(await call()).toMatchObject({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url).endsWith(`${ROOT}${path}`)).toBe(true);
    expect(init?.method ?? 'GET').toBe(method);
    expect(init?.body ? JSON.parse(String(init.body)) : undefined).toEqual(body);
});
