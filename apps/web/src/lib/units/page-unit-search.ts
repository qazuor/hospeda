/**
 * @file page-unit-search.ts
 * @description The people and the dates in force on the page of a complex or hotel (HOS-55), for
 * every «Consultar» of it. The finder has the last word once it is running; before that, or on a
 * page without one, it is what the search brought in the fragment.
 *
 * Moving to `#contact`, or coming back from the photos to `#consult`, drops the fragment. The last
 * search of the page is kept in this tab for those cases, and never leaves the browser.
 */

import { z } from 'zod';
import { isUnitSearchHash, parseUnitSearch, type UnitSearch } from './search-carryover';

const STORAGE_KEY = 'hospeda:unit-search';
const storedSchema = z.object({ path: z.string(), hash: z.string() });

/** Value of `data-unit-finder` in the HTML of the server: what is set in it is not known yet. */
export const PENDING_FINDER = 'pending';

/** For how many people and when. Both days or neither. */
export interface PageUnitSearch {
    readonly guests?: number;
    readonly checkIn?: string;
    readonly checkOut?: string;
}

/** The days of a search are the ones of the place, wherever the visitor is. */
function readToday(): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const read = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((part) => part.type === type)?.value ?? '';
    return `${read('year')}-${read('month')}-${read('day')}`;
}

/** Reads the search in the address, or `null` when it carries none that can be used. */
export function readAddressSearch(): UnitSearch | null {
    return parseUnitSearch({ hash: window.location.hash, today: readToday() });
}

/**
 * Keeps the search of this page for when the address no longer carries it.
 *
 * @param input.hash - The fragment, with its `#`. An empty one forgets what was kept.
 */
export function rememberUnitSearch({ hash }: { readonly hash: string }): void {
    try {
        if (hash === '') sessionStorage.removeItem(STORAGE_KEY);
        else {
            const kept = { path: window.location.pathname, hash };
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
        }
    } catch {
        // Without storage only the address counts.
    }
}

/** Reads the search of the address or, on another anchor of the same page, the one it had. */
export function recallUnitSearch(): UnitSearch | null {
    const { hash, pathname } = window.location;
    if (hash === '' || isUnitSearchHash(hash)) return readAddressSearch();
    try {
        const raw: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
        const kept = storedSchema.safeParse(raw).data;
        if (kept?.path !== pathname) return null;
        return parseUnitSearch({ hash: kept.hash, today: readToday() });
    } catch {
        return null;
    }
}

/**
 * Reads the people and the dates in force.
 *
 * @param input.root - Where the finder is: the page, or the section of a link.
 */
export function readPageUnitSearch({
    root
}: {
    readonly root: ParentNode | null | undefined;
}): PageUnitSearch {
    const finder = root?.querySelector<HTMLElement>('[data-unit-finder]')?.dataset;
    if (finder && finder.unitFinder !== PENDING_FINDER) {
        const { unitGuests, unitCheckIn: checkIn, unitCheckOut: checkOut } = finder;
        return {
            ...(unitGuests ? { guests: Number(unitGuests) } : {}),
            ...(checkIn && checkOut ? { checkIn, checkOut } : {})
        };
    }
    const search = recallUnitSearch();
    return { ...(search?.guests ? { guests: search.guests } : {}), ...search?.stay };
}

function followAddress(): void {
    const { hash } = window.location;
    if (hash === '' || isUnitSearchHash(hash)) rememberUnitSearch({ hash });
}

let isStarted = false;

/** Starts keeping the search of the address. Safe to call more than once. */
export function initUnitSearchMemory(): void {
    if (isStarted) return;
    isStarted = true;
    document.addEventListener('astro:page-load', followAddress);
    window.addEventListener('hashchange', followAddress);
}
