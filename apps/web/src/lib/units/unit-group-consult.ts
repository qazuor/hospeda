/**
 * @file unit-group-consult.ts
 * @description Makes the «Consultar» link of each unit card open the page's contact panel. Until
 * the panel island is ready, or without JavaScript, the link keeps its anchor to the contact block.
 */

import { isListingContactPanelReady } from '@/components/listing/contact/listing-contact-readiness';
import { openListingContactPanel } from '@/lib/listing-contact/listing-contact-events';

const boundDocuments = new WeakSet<Document>();

/**
 * Starts listening. Safe to call more than once on the same document.
 *
 * @param input.document - The page.
 */
export function initUnitGroupConsult({ document }: { readonly document: Document }): void {
    if (boundDocuments.has(document)) return;
    boundDocuments.add(document);

    document.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('a[data-unit-group-consult]');
        if (!link) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const { panelId } = link.dataset;
        if (!panelId || !isListingContactPanelReady({ panelId })) return;
        event.preventDefault();
        // Safari does not focus clicked links. Give the dialog a trigger to restore.
        link.focus({ preventScroll: true });
        openListingContactPanel({ origin: 'summary', focus: 'form' });
    });
}
