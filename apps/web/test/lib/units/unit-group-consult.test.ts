import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markListingContactPanelReady } from '../../../src/components/listing/contact/listing-contact-readiness';
import { openListingContactPanel } from '../../../src/lib/listing-contact/listing-contact-events';
import { initUnitGroupConsult } from '../../../src/lib/units/unit-group-consult';

vi.mock('../../../src/lib/listing-contact/listing-contact-events', () => ({
    openListingContactPanel: vi.fn()
}));

const PANEL_ID = 'panel';
let window: JSDOM['window'];

beforeEach(() => {
    vi.mocked(openListingContactPanel).mockClear();
    window = new JSDOM(
        `<a href="#contact" data-unit-group-consult data-panel-id="${PANEL_ID}">Consultar</a>`
    ).window;
    vi.stubGlobal('Element', window.Element);
    initUnitGroupConsult({ document: window.document });
    initUnitGroupConsult({ document: window.document });
});
afterEach(() => vi.unstubAllGlobals());

/** Clicks the link and says whether the browser would still follow its anchor. */
function click(init: { readonly ctrlKey?: boolean } = {}): boolean {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    return window.document.querySelector('a')?.dispatchEvent(event) ?? false;
}

it('keeps the anchor to the contact block until the panel is ready', () => {
    expect(click()).toBe(true);
    expect(openListingContactPanel).not.toHaveBeenCalled();
});

it('opens the panel on its form, once, and leaves a modified click to the browser', () => {
    const clear = markListingContactPanelReady({ panelId: PANEL_ID });

    expect(click({ ctrlKey: true })).toBe(true);
    expect(click()).toBe(false);
    clear();

    expect(openListingContactPanel).toHaveBeenCalledOnce();
    expect(openListingContactPanel).toHaveBeenCalledWith({ origin: 'summary', focus: 'form' });
});
