// @vitest-environment jsdom
/**
 * @file locale-navigation-guard.test.ts
 * @description A soft navigation that lands in another language becomes a full
 * page load (HOS-3226).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hardNavigateMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate: hardNavigateMock }));

import { installLocaleNavigationGuard } from '@/lib/locale-navigation-guard';

const ORIGIN = 'https://hospeda.test';

interface NavigateInput {
    readonly landsOn?: string;
    readonly incoming: string | null;
    readonly navigationType?: 'push' | 'replace' | 'traverse';
    readonly formData?: FormData;
    readonly isAborted?: boolean;
    readonly isDelegated?: boolean;
}

/** Plays the router: dispatches the event, runs its loader, reports if it would swap. */
async function navigate({
    landsOn = '/en/mi-cuenta/?a=1#b',
    incoming,
    navigationType = 'push',
    formData,
    isAborted = false,
    isDelegated = false
}: NavigateInput): Promise<'swap' | 'held'> {
    const controller = new AbortController();
    const event = Object.assign(new Event('astro:before-preparation', { cancelable: true }), {
        to: new URL('/es/mi-cuenta/', ORIGIN),
        navigationType,
        formData,
        signal: controller.signal,
        newDocument: document,
        loader: async () => {
            // The router's own loader: follows the redirect and parses the page.
            event.to = new URL(landsOn, ORIGIN);
            const parsed = document.implementation.createHTMLDocument('');
            if (incoming) parsed.documentElement.setAttribute('data-locale', incoming);
            event.newDocument = parsed;
            if (isAborted) controller.abort();
            if (isDelegated) event.preventDefault();
        }
    });
    document.dispatchEvent(event);
    return Promise.race([
        event.loader().then(() => 'swap' as const),
        new Promise<'held'>((resolve) => setTimeout(() => resolve('held'), 20))
    ]);
}

describe('locale navigation guard', () => {
    beforeEach(() => {
        hardNavigateMock.mockReset();
        document.documentElement.setAttribute('data-locale', 'es');
        installLocaleNavigationGuard();
    });

    it('loads the redirected URL in full, once, and never lets the router swap it', async () => {
        expect(await navigate({ incoming: 'en' })).toBe('held');
        expect(hardNavigateMock).toHaveBeenCalledExactlyOnceWith({
            href: `${ORIGIN}/en/mi-cuenta/?a=1#b`,
            replace: false
        });
    });

    it.each([
        'replace',
        'traverse'
    ] as const)('adds no history entry to a %s navigation', async (navigationType) => {
        await navigate({ incoming: 'en', navigationType });
        expect(hardNavigateMock.mock.calls[0]?.[0].replace).toBe(true);
    });

    it.each<[string, NavigateInput]>([
        ['the same language', { incoming: 'es' }],
        ['a document that names no language', { incoming: null }],
        ['an aborted navigation', { incoming: 'en', isAborted: true }],
        [
            'a navigation the router already gave to the browser',
            { incoming: 'en', isDelegated: true }
        ],
        [
            'the page a POST rendered itself',
            { incoming: 'en', landsOn: '/es/mi-cuenta/', formData: new FormData() }
        ]
    ])('leaves %s to the router', async (_name, input) => {
        expect(await navigate(input)).toBe('swap');
        expect(hardNavigateMock).not.toHaveBeenCalled();
    });

    it('covers a form whose answer redirected to another language', async () => {
        expect(await navigate({ incoming: 'en', formData: new FormData() })).toBe('held');
    });
});
