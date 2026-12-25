/**
 * @file locale-navigation-guard.ts
 * @description Turns every soft navigation that lands in another language into
 * a full page load (HOS-3226).
 *
 * `<ClientRouter />` follows redirects inside its own `fetch`, so a link to
 * `/es/...` that the server answers with a 302 to `/en/...` is swapped in place.
 * The incoming islands then hydrate during the swap, before the router re-runs
 * the head scripts that load the new language's dictionary, and render with the
 * old one. `data-astro-reload` cannot cover it: the link does not know it will
 * be redirected.
 *
 * The guard wraps the router's loader, where the incoming document is known and
 * nothing has been swapped or pushed to the history yet. It compares languages,
 * never URLs, so it needs no list of exempt routes, and the landing document is
 * a fresh load, so it cannot repeat.
 */

import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { hardNavigate } from '@/lib/hard-navigate';

let installed = false;

/** Language a document was rendered in, or `null` when it does not say. */
function readDocumentLocale(target: Document | undefined): string | null {
    return target?.documentElement.getAttribute('data-locale') ?? null;
}

function onBeforePreparation(rawEvent: Event): void {
    const event = rawEvent as TransitionBeforePreparationEvent;
    const load = event.loader;
    const requestedHref = event.to.href;

    event.loader = async (): Promise<void> => {
        await load();
        if (event.defaultPrevented || event.signal.aborted) return;

        const incoming = readDocumentLocale(event.newDocument);
        const current = readDocumentLocale(document);
        if (!incoming || !current || incoming === current) return;
        // The page a POST rendered itself cannot be fetched again with a GET.
        if (event.formData && event.to.href === requestedHref) return;

        hardNavigate({ href: event.to.href, replace: event.navigationType !== 'push' });
        // Never settles: the router must neither swap nor start its own load.
        // This document is being replaced, and a newer click still aborts it.
        await new Promise<never>(() => undefined);
    };
}

/** Installs the guard once per document. Later calls do nothing. */
export function installLocaleNavigationGuard(): void {
    if (installed) return;
    installed = true;
    document.addEventListener('astro:before-preparation', onBeforePreparation);
}
