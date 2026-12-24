/**
 * @file umami-tracking-mode-all.test.ts
 * @description HOS-3216: the Umami wiring under the `all` tracking mode, plus
 * the fail-closed paths of the mode read (AC-6 to AC-11, AC-13). The `consent`
 * mode cases live in the sibling files, which pin the mode to `consent`.
 *
 * The real loader, pageview, client and identity gate run; consent is the real
 * cookie, the mode endpoint is a stubbed `fetch`, and `window.umami` is the
 * shared tracker stub.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ensureTrackingModeLoaded,
    getTrackingMode,
    isAnalyticsAllowed,
    resetTrackingModeForTests,
    TRACKING_MODE_TTL_MS
} from '@/lib/analytics/tracking-mode';
import {
    identifyUser,
    markVisitorAnonymous,
    resetUser,
    trackEvent
} from '@/lib/analytics/umami-client';
import {
    startUmamiLoader,
    UMAMI_DISABLED_STORAGE_KEY,
    UMAMI_TRACKER_SCRIPT_ID
} from '@/lib/analytics/umami-loader';
import { saveConsent } from '@/lib/cookie-consent';
import {
    flushMicrotasks,
    installUmamiTrackerStub,
    renderTrackerElement,
    startPageviews,
    unloadPage
} from '../../helpers/umami-tracker-stub';

function setConsent(analytics: boolean): void {
    saveConsent({ crashReporting: false, analytics, marketing: false });
}

function modeResponse(mode: string, status = 200): Response {
    return new Response(JSON.stringify({ success: true, data: { mode } }), { status });
}

function trackerScripts(): NodeListOf<HTMLScriptElement> {
    return document.head.querySelectorAll<HTMLScriptElement>(`script#${UMAMI_TRACKER_SCRIPT_ID}`);
}

/** Lets the mode read, its `.then` handlers and the queued microtasks run. */
async function settle(): Promise<void> {
    for (let index = 0; index < 4; index += 1) await flushMicrotasks();
}

function pageLoad(): void {
    document.dispatchEvent(new Event('astro:page-load'));
}

let stops: Array<() => void> = [];

beforeEach(() => {
    resetTrackingModeForTests();
});

afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
    resetUser();
    unloadPage();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, 'umami');
    window.localStorage.clear();
    // biome-ignore lint/suspicious/noDocumentCookie: Clear the consent fixture in jsdom.
    document.cookie = 'cookie-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});

describe('tracker loader', () => {
    it('AC-6: injects nothing in consent mode for a visitor without consent', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('consent')));
        renderTrackerElement();

        stops.push(startUmamiLoader().stop);
        await settle();

        expect(trackerScripts()).toHaveLength(0);
    });

    it('AC-7: injects the tracker in all mode without consent', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('all')));
        renderTrackerElement();

        stops.push(startUmamiLoader().stop);
        await settle();

        expect(trackerScripts()).toHaveLength(1);
    });

    it('AC-8: fails closed (no tracker) on a 500, a bad body and a network error', async () => {
        for (const answer of [
            () => Promise.resolve(modeResponse('all', 500)),
            () => Promise.resolve(new Response('{"success":true,"data":{"mode":"x"}}')),
            () => Promise.reject(new TypeError('offline'))
        ]) {
            resetTrackingModeForTests();
            vi.stubGlobal('fetch', vi.fn().mockImplementation(answer));
            document.head.innerHTML = '';
            renderTrackerElement();

            const { stop } = startUmamiLoader();
            await settle();
            stop();

            expect(trackerScripts()).toHaveLength(0);
        }
    });

    it('AC-10: accepting the banner in all mode does not inject a second time', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('all')));
        renderTrackerElement();
        stops.push(startUmamiLoader().stop);
        await settle();

        setConsent(true);

        expect(trackerScripts()).toHaveLength(1);
    });

    it('AC-11: revoking consent in all mode keeps the tracker enabled', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('all')));
        renderTrackerElement();
        setConsent(true);
        stops.push(startUmamiLoader().stop);
        resetTrackingModeForTests({ mode: 'all' });

        setConsent(false);

        // The revoke branch ran (consent is gone) yet the mode keeps measuring.
        expect(isAnalyticsAllowed()).toBe(true);
        expect(trackerScripts()).toHaveLength(1);
        expect(window.localStorage.getItem(UMAMI_DISABLED_STORAGE_KEY)).toBeNull();
    });

    it('AC-11 control: the same revoke in consent mode DOES disable the tracker', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('consent')));
        renderTrackerElement();
        setConsent(true);
        stops.push(startUmamiLoader().stop);
        resetTrackingModeForTests({ mode: 'consent' });

        setConsent(false);

        expect(isAnalyticsAllowed()).toBe(false);
        expect(window.localStorage.getItem(UMAMI_DISABLED_STORAGE_KEY)).toBe('1');
    });

    it('a long-open tab that turns all into consent stops sending without navigating', async () => {
        vi.useFakeTimers();
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(modeResponse('all'))
            .mockResolvedValue(modeResponse('consent'));
        vi.stubGlobal('fetch', fetchMock);
        renderTrackerElement();
        const umami = installUmamiTrackerStub();
        await ensureTrackingModeLoaded();
        expect(isAnalyticsAllowed()).toBe(true);
        await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS + 1);

        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(10);
        identifyUser('user-1');
        trackEvent('search_performed', { search_type: 'accommodation' });
        await vi.advanceTimersByTimeAsync(10);

        expect(isAnalyticsAllowed()).toBe(false);
        expect(umami.identify).not.toHaveBeenCalled();
        expect(umami.track).not.toHaveBeenCalled();
    });

    it('AC-13: going back to consent sets umami.disabled once the TTL passed', async () => {
        vi.useFakeTimers();
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(modeResponse('all'))
            .mockResolvedValue(modeResponse('consent'));
        vi.stubGlobal('fetch', fetchMock);
        renderTrackerElement({ clientRouter: true });
        installUmamiTrackerStub();
        startPageviews();
        stops.push(startUmamiLoader().stop);
        await vi.advanceTimersByTimeAsync(10);
        expect(trackerScripts()).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS + 1);
        pageLoad();
        await vi.advanceTimersByTimeAsync(10);

        expect(getTrackingMode()).toBe('consent');
        expect(window.localStorage.getItem(UMAMI_DISABLED_STORAGE_KEY)).toBe('1');
    });
});

describe('pageview', () => {
    it('AC-6: sends no pageview in consent mode without consent', async () => {
        resetTrackingModeForTests({ mode: 'consent' });
        renderTrackerElement({ clientRouter: true });
        const umami = installUmamiTrackerStub();
        startPageviews();

        pageLoad();
        await settle();

        expect(umami.track).not.toHaveBeenCalled();
    });

    it('AC-7/AC-8: sends exactly one pageview, and only after the mode was read', async () => {
        let answer: (response: Response) => void = () => undefined;
        vi.stubGlobal(
            'fetch',
            vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)))
        );
        renderTrackerElement({ clientRouter: true });
        const umami = installUmamiTrackerStub();
        startPageviews();

        pageLoad();
        await settle();
        expect(umami.track).not.toHaveBeenCalled();

        answer(modeResponse('all'));
        await settle();

        expect(umami.track).toHaveBeenCalledTimes(1);
    });

    it('AC-8: an endpoint slower than the timeout means no pageview', async () => {
        vi.useFakeTimers();
        vi.stubGlobal(
            'fetch',
            vi.fn(
                (_url: string, init: RequestInit) =>
                    new Promise<Response>((_resolve, reject) => {
                        init.signal?.addEventListener('abort', () =>
                            reject(new DOMException('aborted', 'AbortError'))
                        );
                    })
            )
        );
        renderTrackerElement({ clientRouter: true });
        const umami = installUmamiTrackerStub();
        startPageviews();

        pageLoad();
        await vi.advanceTimersByTimeAsync(2500);

        expect(umami.track).not.toHaveBeenCalled();
    });

    it('AC-10: accepting analytics after the pageview does not count the page again', async () => {
        resetTrackingModeForTests({ mode: 'all' });
        renderTrackerElement({ clientRouter: true });
        const umami = installUmamiTrackerStub();
        startPageviews();
        pageLoad();
        await settle();
        expect(umami.track).toHaveBeenCalledTimes(1);

        setConsent(true);
        await settle();

        expect(umami.track).toHaveBeenCalledTimes(1);
    });

    it('does not count the page twice when consent lands while the mode is loading', async () => {
        let answer: (response: Response) => void = () => undefined;
        vi.stubGlobal(
            'fetch',
            vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)))
        );
        renderTrackerElement({ clientRouter: true });
        const umami = installUmamiTrackerStub();
        startPageviews();
        pageLoad();
        await settle();

        setConsent(true);
        await settle();
        answer(modeResponse('all'));
        await settle();

        expect(umami.track).toHaveBeenCalledTimes(1);
    });

    it('counts the current page once when the mode turns to all after it was dropped', async () => {
        vi.useFakeTimers();
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(modeResponse('consent'))
            .mockResolvedValue(modeResponse('all'));
        vi.stubGlobal('fetch', fetchMock);
        renderTrackerElement({ clientRouter: true });
        const umami = installUmamiTrackerStub();
        startPageviews();
        pageLoad();
        await vi.advanceTimersByTimeAsync(10);
        expect(umami.track).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(TRACKING_MODE_TTL_MS + 1);
        pageLoad();
        await vi.advanceTimersByTimeAsync(10);

        expect(umami.track).toHaveBeenCalledTimes(1);
    });

    it('AC-11: revoking consent in all mode lets the next pageview through', async () => {
        resetTrackingModeForTests({ mode: 'all' });
        setConsent(true);
        renderTrackerElement({ clientRouter: true });
        const umami = installUmamiTrackerStub();
        startPageviews();
        pageLoad();
        await settle();

        setConsent(false);
        window.history.pushState({}, '', '/next/');
        pageLoad();
        await settle();

        expect(umami.track).toHaveBeenCalledTimes(2);
    });
});

describe('events and identity', () => {
    it('AC-6/AC-7: drops an event in consent mode and sends it in all mode, without consent', () => {
        renderTrackerElement();
        const umami = installUmamiTrackerStub();

        resetTrackingModeForTests({ mode: 'consent' });
        trackEvent('search_performed', { search_type: 'accommodation' });
        const afterConsentMode = umami.track.mock.calls.length;
        resetTrackingModeForTests({ mode: 'all' });
        trackEvent('search_performed', { search_type: 'accommodation' });

        expect(afterConsentMode).toBe(0);
        expect(umami.track).toHaveBeenCalledTimes(1);
    });

    it('AC-9: identifies a logged-in visitor without consent in all mode, before the pageview', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('all')));
        renderTrackerElement({ clientRouter: true, awaitIdentity: true });
        const umami = installUmamiTrackerStub();
        startPageviews();
        pageLoad();
        await settle();
        expect(umami.track).not.toHaveBeenCalled();

        identifyUser('user-1');
        await settle();

        expect(umami.identify).toHaveBeenCalledTimes(1);
        expect(umami.identifyCaches).toEqual([undefined]);
        expect(umami.track).toHaveBeenCalledTimes(1);
        const identifyOrder = umami.identify.mock.invocationCallOrder[0] ?? Number.NaN;
        const trackOrder = umami.track.mock.invocationCallOrder[0] ?? Number.NaN;
        expect(identifyOrder).toBeLessThan(trackOrder);
    });

    it('does not identify without consent in consent mode, and releases the pageview hold', async () => {
        resetTrackingModeForTests({ mode: 'consent' });
        renderTrackerElement({ clientRouter: true, awaitIdentity: true });
        const umami = installUmamiTrackerStub();
        startPageviews();
        pageLoad();

        identifyUser('user-1');
        markVisitorAnonymous();
        await settle();

        expect(umami.identify).not.toHaveBeenCalled();
        expect(umami.track).not.toHaveBeenCalled();
    });

    it('AC-11: revoking consent in all mode neither forgets the identity nor reloads', async () => {
        resetTrackingModeForTests({ mode: 'all' });
        setConsent(true);
        renderTrackerElement();
        const umami = installUmamiTrackerStub();
        const reload = vi.fn();
        const original = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: { ...original, reload }
        });
        try {
            identifyUser('user-1');
            await settle();
            expect(umami.identify).toHaveBeenCalledTimes(1);

            setConsent(false);
            await settle();

            expect(reload).not.toHaveBeenCalled();
        } finally {
            Object.defineProperty(window, 'location', { configurable: true, value: original });
        }
    });
});
