/**
 * HOS-55 (US-9): a page opened from a search goes to the units, once.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scrollToListingSection } from '../../../src/lib/listing-detail/section-scroll';
import { initUnitSearchScroll } from '../../../src/lib/units/unit-search-scroll';

vi.mock('../../../src/lib/listing-detail/section-scroll', () => ({
    scrollToListingSection: vi.fn()
}));
const scroll = vi.mocked(scrollToListingSection);
const load = (): boolean => document.dispatchEvent(new Event('astro:page-load'));

beforeEach(() => {
    scroll.mockClear();
    document.body.innerHTML = '<section id="unidades"></section>';
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    initUnitSearchScroll();
    initUnitSearchScroll();
});
afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/');
});

it('goes once for each entry, and keeps the state of the router', () => {
    window.history.replaceState({ index: 1 }, '', '/x/#unidades?minGuests=8');

    load();
    load();

    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll.mock.calls[0]?.[0]).toMatchObject({
        target: document.getElementById('unidades'),
        reduceMotion: true
    });
    expect(window.history.state).toMatchObject({ index: 1 });
    expect(window.location.hash).toBe('#unidades?minGuests=8');
});

it.each(['', '#contact', '#unidades'])('leaves %j to the browser', (hash) => {
    window.history.replaceState({ index: 1 }, '', `/x/${hash}`);
    load();
    expect(scroll).not.toHaveBeenCalled();
});
