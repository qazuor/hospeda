import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isFeatureEnabled } from '@/lib/feature-flags';

const fetchMock = vi.fn();
const ask = () => isFeatureEnabled({ key: 'feedback-widget' });
const answer = (isEnabled: boolean) =>
    fetchMock.mockImplementationOnce(async () =>
        Response.json({ success: true, data: { 'feedback-widget': isEnabled } })
    );

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('isFeatureEnabled', () => {
    it('shares the request between simultaneous questions', async () => {
        answer(false);
        expect(await Promise.all([ask(), ask()])).toEqual([false, false]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('remembers nothing between questions', async () => {
        answer(false);
        answer(true);
        expect(await ask()).toBe(false);
        expect(await ask()).toBe(true);
    });

    it('uses the declared value after a failure, and asks again the next time', async () => {
        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        answer(false);
        expect(await ask()).toBe(true);
        expect(await ask()).toBe(false);
    });

    it.each([
        ['null', null],
        ['no data', { success: true }],
        ['another type', { success: true, data: { 'feedback-widget': 'no' } }]
    ])('uses the declared value when the answer is not usable (%s)', async (_case, body) => {
        fetchMock.mockImplementationOnce(async () => Response.json(body));
        expect(await ask()).toBe(true);
    });
});
