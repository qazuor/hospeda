import { isListingContactPanelReady } from '@/components/listing/contact/listing-contact-readiness';
import { openListingContactPanel } from '@/lib/listing-contact/listing-contact-events';

const boundDocuments = new WeakSet<Document>();

/**
 * Makes each departure's «Consultar» link open the contact panel with that
 * departure's date already written in the inquiry. Until the panel island is
 * ready the link keeps its in-page anchor behaviour.
 */
export function initDepartureConsult({ document }: { readonly document: Document }): void {
    if (boundDocuments.has(document)) return;
    boundDocuments.add(document);

    document.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('a[data-departure-consult]');
        if (!link) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const { panelId, message } = link.dataset;
        if (!panelId || !message || !isListingContactPanelReady({ panelId })) return;
        event.preventDefault();
        // Safari does not focus clicked links. Give Dialog a trigger to restore.
        link.focus({ preventScroll: true });
        openListingContactPanel({ origin: 'summary', focus: 'form', message });
    });
}
