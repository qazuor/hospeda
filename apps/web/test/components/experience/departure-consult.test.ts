// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initDepartureConsult } from '../../../src/components/experience/departure-consult';
import { markListingContactPanelReady } from '../../../src/components/listing/contact/listing-contact-readiness';
import { onListingContactPanelOpen } from '../../../src/lib/listing-contact/listing-contact-events';

const message = 'Hola, quería consultar por la salida del 1 ene 2099.';

function renderLink(): HTMLAnchorElement {
    document.body.innerHTML = `<a href="#experience-contact" data-departure-consult
        data-panel-id="panel" data-message="${message}">Consultar</a>`;
    return document.querySelector('a') as HTMLAnchorElement;
}

function click(link: HTMLAnchorElement): MouseEvent {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    return event;
}

describe('initDepartureConsult', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('opens the panel once with the departure date drafted', () => {
        const handler = vi.fn();
        const unsubscribe = onListingContactPanelOpen(handler);
        const ready = markListingContactPanelReady({ panelId: 'panel' });
        initDepartureConsult({ document });
        initDepartureConsult({ document });

        const event = click(renderLink());

        expect(event.defaultPrevented).toBe(true);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler).toHaveBeenCalledWith({ origin: 'summary', focus: 'form', message });
        ready();
        unsubscribe();
    });

    it('keeps the anchor behaviour while the panel is not ready', () => {
        const handler = vi.fn();
        const unsubscribe = onListingContactPanelOpen(handler);
        initDepartureConsult({ document });

        const event = click(renderLink());

        expect(event.defaultPrevented).toBe(false);
        expect(handler).not.toHaveBeenCalled();
        unsubscribe();
    });
});
