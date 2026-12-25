// @vitest-environment jsdom
/**
 * @file auth-exit-navigation.test.ts
 * @description Leaving the auth section with a soft navigation becomes a full
 * page load, so the destination's first Umami pageview waits for the identify.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const hardNavigateMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate: hardNavigateMock }));

import { installAuthExitNavigation, isAuthSectionPath } from '@/lib/analytics/auth-exit-navigation';

interface NavigateInput {
    readonly to: string;
    readonly navigationType?: 'push' | 'replace' | 'traverse';
    readonly formData?: FormData;
}

/** Plays the router: dispatches the event, runs its loader, reports if it would swap. */
async function navigate({
    to,
    navigationType = 'push',
    formData
}: NavigateInput): Promise<'swap' | 'held'> {
    const event = Object.assign(new Event('astro:before-preparation', { cancelable: true }), {
        to: new URL(to, window.location.origin),
        navigationType,
        formData,
        loader: async () => undefined
    });
    document.dispatchEvent(event);
    return Promise.race([
        event.loader().then(() => 'swap' as const),
        new Promise<'held'>((resolve) => setTimeout(() => resolve('held'), 20))
    ]);
}

describe('auth exit navigation', () => {
    beforeAll(() => {
        installAuthExitNavigation();
        installAuthExitNavigation();
    });

    beforeEach(() => {
        hardNavigateMock.mockReset();
    });

    it('turns a soft navigation out of /auth/ into a full load', async () => {
        const result = await navigate({ to: '/es/mi-cuenta/?a=1' });

        expect(result).toBe('held');
        expect(hardNavigateMock).toHaveBeenCalledTimes(1);
        expect(hardNavigateMock).toHaveBeenCalledWith({
            href: `${window.location.origin}/es/mi-cuenta/?a=1`,
            replace: false
        });
    });

    it('replaces the history entry on a back/forward or replace navigation', async () => {
        await navigate({ to: '/es/', navigationType: 'traverse' });

        expect(hardNavigateMock).toHaveBeenCalledWith({
            href: `${window.location.origin}/es/`,
            replace: true
        });
    });

    it('keeps soft navigation inside the auth section', async () => {
        const result = await navigate({ to: '/en/auth/signup/' });

        expect(result).toBe('swap');
        expect(hardNavigateMock).not.toHaveBeenCalled();
    });

    it('leaves a form submission to the router', async () => {
        const result = await navigate({ to: '/es/mi-cuenta/', formData: new FormData() });

        expect(result).toBe('swap');
        expect(hardNavigateMock).not.toHaveBeenCalled();
    });

    it('matches the auth section on whole path segments only', () => {
        for (const lang of ['es', 'en', 'pt']) {
            expect(isAuthSectionPath({ pathname: `/${lang}/auth` })).toBe(true);
            expect(isAuthSectionPath({ pathname: `/${lang}/auth/signin/` })).toBe(true);
        }
        expect(isAuthSectionPath({ pathname: '/es/autores/' })).toBe(false);
        expect(isAuthSectionPath({ pathname: '/es/mi-cuenta/auth/' })).toBe(false);
    });
});
