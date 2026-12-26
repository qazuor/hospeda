/**
 * @file auth-exit-navigation.ts
 * @description A soft navigation that leaves the auth section becomes a full
 * page load.
 *
 * `AuthLayout` loads the Umami tracker but mounts no UserMenu, so its first
 * pageview goes out anonymously and hands the tracker an `x-umami-cache` token.
 * The tracker survives a `ClientRouter` swap, and `umami-client.ts` skips the
 * identify once a token exists, so a signed-in visitor who reached `/auth/` and
 * soft-navigated to their account would stay anonymous for the rest of the
 * document. A full load gives the destination a fresh tracker whose first
 * pageview waits for the identify (`umami-identity-gate.ts`).
 */

import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { hardNavigate } from '@/lib/hard-navigate';

/** `/<locale>/auth` and everything under it. */
const AUTH_PATH = /^\/(?:es|en|pt)\/auth(?:\/|$)/;

let installed = false;

/**
 * Whether `pathname` belongs to the auth section.
 *
 * @param input.pathname - A URL pathname.
 * @returns `true` for `/<locale>/auth` and its sub-paths.
 */
export function isAuthSectionPath({ pathname }: { readonly pathname: string }): boolean {
    return AUTH_PATH.test(pathname);
}

function onBeforePreparation(rawEvent: Event): void {
    const event = rawEvent as TransitionBeforePreparationEvent;
    // The page a POST rendered itself cannot be fetched again with a GET.
    if (event.formData) return;
    if (event.to.origin !== window.location.origin) return;
    if (isAuthSectionPath({ pathname: event.to.pathname })) return;

    event.loader = async (): Promise<void> => {
        hardNavigate({ href: event.to.href, replace: event.navigationType !== 'push' });
        // Never settles: the router must neither swap nor start its own load.
        await new Promise<never>(() => undefined);
    };
}

/** Installs the handler once per document. Later calls do nothing. */
export function installAuthExitNavigation(): void {
    if (installed) return;
    installed = true;
    document.addEventListener('astro:before-preparation', onBeforePreparation);
}
