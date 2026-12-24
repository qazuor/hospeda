/**
 * @file read-only-snippet.test.ts
 * @description Executes the inline script that keeps a listing preview read-only (HOS-354).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LISTING_PREVIEW_READ_ONLY_SNIPPET } from '@/lib/listing-preview/read-only.snippet';

describe('read-only guard', () => {
    const realFetch = vi.fn(async () => new Response('ok'));
    const realBeacon = vi.fn(() => true);
    let assign = vi.fn();

    beforeEach(() => {
        realFetch.mockClear();
        realBeacon.mockClear();
        assign = vi.fn();
        document.body.innerHTML = '';
        (window as { __listingPreviewReadOnly?: boolean }).__listingPreviewReadOnly = false;
        window.fetch = realFetch as never;
        Object.defineProperty(navigator, 'sendBeacon', {
            value: realBeacon,
            configurable: true,
            writable: true
        });
        // Runs the inline script the way the browser does. The body is a constant of ours.
        new Function('location', LISTING_PREVIEW_READ_ONLY_SNIPPET)({ assign });
    });

    it('refuses writes while the document is a preview, and lets reads through', async () => {
        document.body.innerHTML = '<p data-listing-preview></p>';

        await expect(window.fetch('/x', { method: 'POST' })).rejects.toThrow(/read-only/);
        await expect(
            window.fetch(new Request('https://a.test/', { method: 'PUT' }))
        ).rejects.toThrow(/read-only/);
        expect(navigator.sendBeacon('/x')).toBe(false);
        expect(() => new XMLHttpRequest().open('DELETE', '/x')).toThrow(/read-only/);
        expect(realFetch).not.toHaveBeenCalled();
        expect(realBeacon).not.toHaveBeenCalled();

        await window.fetch('/x');
        expect(realFetch).toHaveBeenCalledTimes(1);
    });

    it('works normally once the reader navigates to another page', async () => {
        await window.fetch('/x', { method: 'POST' });
        expect(navigator.sendBeacon('/x')).toBe(true);
        expect(realFetch).toHaveBeenCalledTimes(1);
    });

    /** Fires the router event that precedes a client-side navigation. */
    function startNavigation(): Event {
        const event = new Event('astro:before-preparation', { cancelable: true });
        Reflect.set(event, 'to', new URL('https://hospeda.test/es/destinos/'));
        document.dispatchEvent(event);
        return event;
    }

    it('leaves a preview with a full page load, so Back never restores it softly', () => {
        document.body.innerHTML = '<p data-listing-preview></p>';

        expect(startNavigation().defaultPrevented).toBe(true);
        expect(assign).toHaveBeenCalledExactlyOnceWith('https://hospeda.test/es/destinos/');
    });

    it('does not touch navigations between other pages', () => {
        expect(startNavigation().defaultPrevented).toBe(false);
        expect(assign).not.toHaveBeenCalled();
    });
});
