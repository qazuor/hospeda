import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markListingContactPanelReady } from '../../../src/components/listing/contact/listing-contact-readiness';
import { openListingContactPanel } from '../../../src/lib/listing-contact/listing-contact-events';
import { initUnitGroupConsult } from '../../../src/lib/units/unit-group-consult';

vi.mock('../../../src/lib/listing-contact/listing-contact-events', () => ({
    openListingContactPanel: vi.fn()
}));

const PANEL_ID = 'panel';
const STAY = { checkIn: '2027-01-10', checkOut: '2027-01-14' };
let window: JSDOM['window'];

beforeEach(() => {
    vi.mocked(openListingContactPanel).mockClear();
    window = new JSDOM(
        `<a href="#contact" data-unit-group-consult data-panel-id="${PANEL_ID}">Consultar</a>
        <a id="card" data-unit-group-consult data-panel-id="${PANEL_ID}" data-unit-group-id="g1"></a>
        <a id="option" data-unit-group-consult data-panel-id="${PANEL_ID}" data-unit-guests="8"
            data-unit-items='[{"groupId":"g1","count":2}]'></a>
        <a id="anyway" data-unit-group-consult data-panel-id="${PANEL_ID}" data-unit-guests="25"></a>
        <section>
            <div data-unit-finder data-unit-guests="3"></div>
            <a id="cabin" data-unit-group-consult data-panel-id="${PANEL_ID}" data-unit-group-id="g1"
                data-unit-sale-mode="UNIT"></a>
            <a id="dorm" data-unit-group-consult data-panel-id="${PANEL_ID}" data-unit-group-id="g2"
                data-unit-sale-mode="BED"></a>
        </section>
        <section>
            <div data-unit-finder></div>
            <a id="lone-dorm" data-unit-group-consult data-panel-id="${PANEL_ID}"
                data-unit-group-id="g2" data-unit-sale-mode="BED"></a>
        </section>
        <section>
            <div data-unit-finder data-unit-check-in="2027-01-10" data-unit-check-out="2027-01-14">
                <a id="dated-option" data-unit-group-consult data-panel-id="${PANEL_ID}"
                    data-unit-guests="8" data-unit-items='[{"groupId":"g1","count":2}]'></a>
                <a id="dated-anyway" data-unit-group-consult data-panel-id="${PANEL_ID}"></a>
            </div>
            <a id="dated-card" data-unit-group-consult data-panel-id="${PANEL_ID}"
                data-unit-group-id="g1" data-unit-sale-mode="UNIT"></a>
        </section>`
    ).window;
    vi.stubGlobal('Element', window.Element);
    vi.stubGlobal('window', window);
    initUnitGroupConsult({ document: window.document });
    initUnitGroupConsult({ document: window.document });
});
afterEach(() => vi.unstubAllGlobals());

/** Clicks the link and says whether the browser would still follow its anchor. */
function click(init: { readonly ctrlKey?: boolean } = {}, selector = 'a'): boolean {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    return window.document.querySelector(selector)?.dispatchEvent(event) ?? false;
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

it.each([
    ['#card', { items: [{ groupId: 'g1', count: 1 }] }],
    ['#option', { guests: 8, items: [{ groupId: 'g1', count: 2 }] }],
    ['#anyway', { guests: 25, items: [] }],
    ['#cabin', { guests: 3, items: [{ groupId: 'g1', count: 1 }] }],
    ['#dorm', { guests: 3, items: [{ groupId: 'g2', count: 3 }] }],
    ['#lone-dorm', { items: [{ groupId: 'g2', count: 1 }] }],
    ['#dated-option', { guests: 8, ...STAY, items: [{ groupId: 'g1', count: 2 }] }],
    ['#dated-anyway', { ...STAY, items: [] }],
    ['#dated-card', { ...STAY, items: [{ groupId: 'g1', count: 1 }] }]
])('tells the panel what %s asks about', (selector, units) => {
    const clear = markListingContactPanelReady({ panelId: PANEL_ID });

    click({}, selector);
    clear();

    expect(openListingContactPanel).toHaveBeenCalledWith({
        origin: 'summary',
        focus: 'form',
        units
    });
});
