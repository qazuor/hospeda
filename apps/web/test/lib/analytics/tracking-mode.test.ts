/**
 * @file tracking-mode.test.ts
 * @description The tracking mode reader and the single permission function
 * (HOS-3216 §6.5): fail-closed reads, the closed initial state, the TTL, the
 * change event and the consent x mode table of `isAnalyticsAllowed`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getConsentMock } = vi.hoisted(() => ({ getConsentMock: vi.fn() }));

vi.mock('@/lib/cookie-consent', () => ({
    CONSENT_CHANGED_EVENT: 'cookie-consent:changed',
    getConsent: getConsentMock
}));
vi.mock('@/lib/env', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/env')>()),
    getApiUrl: () => 'https://api.test'
}));

import {
    ensureTrackingModeLoaded,
    getTrackingMode,
    isAnalyticsAllowed,
    loadTrackingMode,
    resetTrackingModeForTests,
    TRACKING_MODE_CHANGED_EVENT,
    TRACKING_MODE_ENDPOINT_PATH,
    TRACKING_MODE_TTL_MS
} from '@/lib/analytics/tracking-mode';

const URL_UNDER_TEST = `https://api.test${TRACKING_MODE_ENDPOINT_PATH}`;

function modeResponse(mode: unknown, status = 200): Response {
    return new Response(JSON.stringify({ success: true, data: { mode } }), { status });
}

function consent(analytics: boolean | null): void {
    getConsentMock.mockReturnValue(
        analytics === null
            ? null
            : { essential: true, analytics, marketing: false, version: 2, timestamp: 1 }
    );
}

describe('tracking mode (HOS-3216)', () => {
    beforeEach(() => {
        resetTrackingModeForTests();
        consent(null);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    describe('initial state', () => {
        it('starts closed: the mode is consent before any read', () => {
            expect(getTrackingMode()).toBe('consent');
            expect(isAnalyticsAllowed()).toBe(false);
        });
    });

    describe('loadTrackingMode', () => {
        it('reads the mode from the public endpoint without credentials', async () => {
            const fetchImpl = vi.fn().mockResolvedValue(modeResponse('all'));

            const mode = await loadTrackingMode({ fetchImpl });

            expect(mode).toBe('all');
            expect(fetchImpl).toHaveBeenCalledTimes(1);
            expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL_UNDER_TEST);
            expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
                method: 'GET',
                credentials: 'omit'
            });
        });

        it.each([
            ['a 500', () => Promise.resolve(modeResponse('all', 500))],
            ['a 404', () => Promise.resolve(modeResponse('all', 404))],
            ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
            [
                'a body that is not an envelope',
                () => Promise.resolve(new Response(JSON.stringify({ mode: 'all' })))
            ],
            [
                'an unsuccessful envelope',
                () =>
                    Promise.resolve(
                        new Response(JSON.stringify({ success: false, data: { mode: 'all' } }))
                    )
            ],
            ['an unknown mode', () => Promise.resolve(modeResponse('everyone'))],
            [
                'extra keys in data',
                () =>
                    Promise.resolve(
                        new Response(
                            JSON.stringify({
                                success: true,
                                data: { mode: 'all', updatedAt: '2026-12-24' }
                            })
                        )
                    )
            ],
            ['a body that is not JSON', () => Promise.resolve(new Response('<html>'))]
        ])('resolves consent on %s', async (_label, answer) => {
            const fetchImpl = vi.fn().mockImplementation(answer);

            await expect(loadTrackingMode({ fetchImpl })).resolves.toBe('consent');
        });

        it('resolves consent when the endpoint is slower than the timeout', async () => {
            vi.useFakeTimers();
            const fetchImpl = vi.fn(
                (_url: string, init: RequestInit) =>
                    new Promise<Response>((_resolve, reject) => {
                        init.signal?.addEventListener('abort', () =>
                            reject(new DOMException('aborted', 'AbortError'))
                        );
                    })
            );

            const pending = loadTrackingMode({
                fetchImpl: fetchImpl as unknown as typeof fetch,
                timeoutMs: 2000
            });
            await vi.advanceTimersByTimeAsync(2001);

            await expect(pending).resolves.toBe('consent');
        });

        it('does not touch the module state', async () => {
            await loadTrackingMode({ fetchImpl: vi.fn().mockResolvedValue(modeResponse('all')) });

            expect(getTrackingMode()).toBe('consent');
        });
    });

    describe('ensureTrackingModeLoaded', () => {
        it('stores the mode and dispatches the change event once', async () => {
            const listener = vi.fn();
            window.addEventListener(TRACKING_MODE_CHANGED_EVENT, listener);
            const fetchImpl = vi.fn().mockResolvedValue(modeResponse('all'));

            await ensureTrackingModeLoaded({ fetchImpl });

            window.removeEventListener(TRACKING_MODE_CHANGED_EVENT, listener);
            expect(getTrackingMode()).toBe('all');
            expect(listener).toHaveBeenCalledTimes(1);
            expect((listener.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({ mode: 'all' });
        });

        it('does not dispatch when the mode stays consent', async () => {
            const listener = vi.fn();
            window.addEventListener(TRACKING_MODE_CHANGED_EVENT, listener);

            await ensureTrackingModeLoaded({
                fetchImpl: vi.fn().mockResolvedValue(modeResponse('consent'))
            });

            window.removeEventListener(TRACKING_MODE_CHANGED_EVENT, listener);
            expect(listener).not.toHaveBeenCalled();
        });

        it('shares one request between concurrent callers', async () => {
            const fetchImpl = vi.fn().mockResolvedValue(modeResponse('all'));

            const [a, b] = await Promise.all([
                ensureTrackingModeLoaded({ fetchImpl }),
                ensureTrackingModeLoaded({ fetchImpl })
            ]);

            expect(fetchImpl).toHaveBeenCalledTimes(1);
            expect([a, b]).toEqual(['all', 'all']);
        });

        it('reuses the read inside the TTL and reads again after it', async () => {
            vi.useFakeTimers();
            const fetchImpl = vi.fn().mockResolvedValue(modeResponse('all'));
            await ensureTrackingModeLoaded({ fetchImpl });

            await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS - 1);
            await ensureTrackingModeLoaded({ fetchImpl });
            expect(fetchImpl).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(2);
            await ensureTrackingModeLoaded({ fetchImpl });
            expect(fetchImpl).toHaveBeenCalledTimes(2);
        });

        it('AC-13: goes back to consent on a later read and says so', async () => {
            vi.useFakeTimers();
            const listener = vi.fn();
            window.addEventListener(TRACKING_MODE_CHANGED_EVENT, listener);
            await ensureTrackingModeLoaded({
                fetchImpl: vi.fn().mockResolvedValue(modeResponse('all'))
            });
            await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS + 1);

            await ensureTrackingModeLoaded({
                fetchImpl: vi.fn().mockResolvedValue(modeResponse('consent'))
            });

            window.removeEventListener(TRACKING_MODE_CHANGED_EVENT, listener);
            expect(getTrackingMode()).toBe('consent');
            expect(listener).toHaveBeenCalledTimes(2);
            expect((listener.mock.calls[1]?.[0] as CustomEvent).detail).toEqual({
                mode: 'consent'
            });
        });

        it('a failed refresh closes the mode instead of keeping all', async () => {
            vi.useFakeTimers();
            await ensureTrackingModeLoaded({
                fetchImpl: vi.fn().mockResolvedValue(modeResponse('all'))
            });
            await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS + 1);

            await ensureTrackingModeLoaded({
                fetchImpl: vi.fn().mockRejectedValue(new TypeError('offline'))
            });

            expect(getTrackingMode()).toBe('consent');
        });

        it('never rejects', async () => {
            await expect(
                ensureTrackingModeLoaded({
                    fetchImpl: vi.fn().mockRejectedValue(new Error('boom'))
                })
            ).resolves.toBe('consent');
        });
    });

    describe('refresh on visibilitychange', () => {
        function setVisibility(state: 'visible' | 'hidden'): void {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => state
            });
            document.dispatchEvent(new Event('visibilitychange'));
        }

        afterEach(() => {
            vi.unstubAllGlobals();
            Reflect.deleteProperty(document, 'visibilityState');
        });

        it('re-reads an expired mode when the tab becomes visible, with no navigation', async () => {
            vi.useFakeTimers();
            const fetchMock = vi
                .fn()
                .mockResolvedValueOnce(modeResponse('all'))
                .mockResolvedValue(modeResponse('consent'));
            vi.stubGlobal('fetch', fetchMock);
            await ensureTrackingModeLoaded();
            expect(getTrackingMode()).toBe('all');
            await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS + 1);

            setVisibility('visible');
            await vi.advanceTimersByTimeAsync(10);

            expect(getTrackingMode()).toBe('consent');
            expect(isAnalyticsAllowed()).toBe(false);
        });

        it('respects the TTL: a fresh read is not repeated', async () => {
            const fetchMock = vi.fn().mockResolvedValue(modeResponse('all'));
            vi.stubGlobal('fetch', fetchMock);
            await ensureTrackingModeLoaded();

            setVisibility('visible');
            await Promise.resolve();

            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('does nothing while the tab is hidden', async () => {
            vi.useFakeTimers();
            const fetchMock = vi.fn().mockResolvedValue(modeResponse('all'));
            vi.stubGlobal('fetch', fetchMock);
            await ensureTrackingModeLoaded();
            await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS + 1);

            setVisibility('hidden');
            await vi.advanceTimersByTimeAsync(10);

            expect(fetchMock).toHaveBeenCalledTimes(1);
        });
    });

    describe('isAnalyticsAllowed (consent x mode)', () => {
        it.each([
            { consent: null, mode: 'consent', allowed: false },
            { consent: false, mode: 'consent', allowed: false },
            { consent: true, mode: 'consent', allowed: true },
            { consent: null, mode: 'all', allowed: true },
            { consent: false, mode: 'all', allowed: true },
            { consent: true, mode: 'all', allowed: true }
        ] as const)('consent=$consent mode=$mode -> $allowed', ({
            consent: given,
            mode,
            allowed
        }) => {
            resetTrackingModeForTests({ mode });
            consent(given);

            expect(isAnalyticsAllowed()).toBe(allowed);
        });
    });
});
