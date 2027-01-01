/**
 * @file unit-occupancy-endpoints.test.ts
 * @description The requests that mark and free the nights of the units (HOS-55).
 */

import { UnitOccupancyBatchHttpBodySchema } from '@repo/schemas';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unitOccupancyApi } from '@/lib/api/unit-occupancy-endpoints';

const UNIT = '00000000-0000-4000-8000-000000000001';
const URL_END = '/api/v1/protected/accommodations/acc-1/units/occupancy/batch';
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ success: true, data: { occupancy: [] } })
);

/** The bodies sent, which the schema of the API takes. */
const bodies = () =>
    fetchMock.mock.calls.map(([url, init]) => {
        expect(url).toMatch(new RegExp(`${URL_END}$`));
        expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
        return UnitOccupancyBatchHttpBodySchema.parse(JSON.parse(String(init?.body)));
    });

beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () =>
        Response.json({ success: true, data: { occupancy: [] } })
    );
});

it('marks the units in one request', async () => {
    const stay = { unitIds: [UNIT], from: '2026-01-10', to: '2026-01-12', note: null };
    await unitOccupancyApi.block({ accommodationId: 'acc-1', ...stay });
    expect(bodies()).toEqual([{ ...stay, action: 'block' }]);
});

it('stops at the first part of a long stay that fails', async () => {
    fetchMock.mockImplementationOnce(async () =>
        Response.json({ success: false, error: { code: 'X', message: 'x' } }, { status: 500 })
    );
    const result = await unitOccupancyApi.free({
        accommodationId: 'acc-1',
        unitId: UNIT,
        from: '2026-01-10',
        to: '2028-01-10'
    });
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty('freedUntil');
    expect(bodies()).toEqual([
        { unitIds: [UNIT], from: '2026-01-10', to: '2027-01-11', action: 'free' }
    ]);
});

it('tells up to which day a long stay was freed when a later part fails', async () => {
    fetchMock
        .mockImplementationOnce(async () =>
            Response.json({ success: true, data: { occupancy: [] } })
        )
        .mockImplementationOnce(async () =>
            Response.json({ success: false, error: { code: 'X', message: 'x' } }, { status: 500 })
        );
    const result = await unitOccupancyApi.free({
        accommodationId: 'acc-1',
        unitId: UNIT,
        from: '2026-01-10',
        to: '2028-01-10'
    });
    expect(result).toMatchObject({ ok: false, freedUntil: '2027-01-11' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('waits more than the default 10 seconds, and then gives up without asking again', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
        (_url, init) =>
            new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () =>
                    reject(new DOMException('aborted', 'AbortError'))
                );
            })
    );
    const answer = vi.fn();
    void unitOccupancyApi
        .free({ accommodationId: 'acc-1', unitId: UNIT, from: '2026-01-10', to: '2026-01-12' })
        .then(answer);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(answer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answer).toHaveBeenCalledWith({
        ok: false,
        error: expect.objectContaining({ status: 408 })
    });
    expect(fetchMock).toHaveBeenCalledOnce();
});
