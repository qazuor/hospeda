/**
 * @file sold-out-store.ts
 * @description Whether every upcoming departure of the experience page is full
 * (HOS-1040, P-183), re-decided on the client because the page is cached. The
 * departures section publishes it; the contact CTAs of the page read it.
 *
 * @module lib/experience/sold-out-store
 */

/** `<html>` data attribute: a view transition drops it with the page. */
const ATTRIBUTE = 'experienceSoldOut';
const EVENT = 'experience:sold-out';

/** Label every contact CTA takes while the experience is sold out. */
export const ASK_NEW_DATES_KEY = 'listing.departures.askNewDates';

/** Publishes the value decided for «now». */
export function publishSoldOut({
    document,
    soldOut
}: {
    readonly document: Document;
    readonly soldOut: boolean;
}): void {
    document.documentElement.dataset[ATTRIBUTE] = String(soldOut);
    document.dispatchEvent(new Event(EVENT));
}

/** The published value, or `fallback` while nothing was published. */
export function readSoldOut({ fallback }: { readonly fallback: boolean }): boolean {
    const value = document.documentElement.dataset[ATTRIBUTE];
    return value === undefined ? fallback : value === 'true';
}

/** Calls `onChange` on every publication; returns the unsubscribe. */
export function subscribeToSoldOut(onChange: () => void): () => void {
    document.addEventListener(EVENT, onChange);
    return () => document.removeEventListener(EVENT, onChange);
}
