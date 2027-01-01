/**
 * @file unit-group-consult.ts
 * @description Makes the «Consultar» links of the unit cards and of the finder open the page's
 * contact panel, and tells it which units they ask about. Until the panel island is ready, or
 * without JavaScript, a link keeps its anchor to the contact block.
 */

import { isListingContactPanelReady } from '@/components/listing/contact/listing-contact-readiness';
import {
    type ListingContactPanelOpen,
    openListingContactPanel
} from '@/lib/listing-contact/listing-contact-events';

/** Units of one group, or beds of a dorm, that a «Consultar» asks about. */
export interface UnitConsultItem {
    readonly groupId: string;
    readonly count: number;
}

/** What is set in the finder of the section a link belongs to: people and dates, if any. */
function readFinder({ link }: { readonly link: HTMLAnchorElement }): DOMStringMap {
    return link.closest('section')?.querySelector<HTMLElement>('[data-unit-finder]')?.dataset ?? {};
}

/**
 * Reads what a «Consultar» asks about: the items of a combination, or one unit of its card, with a
 * bed for each person in a dorm, for the people and the dates on show in the finder. The event checks the shape before the panel receives it.
 */
function readConsultedUnits({
    link
}: {
    readonly link: HTMLAnchorElement;
}): ListingContactPanelOpen['units'] {
    const { unitGroupId, unitItems, unitSaleMode } = link.dataset;
    const finder = readFinder({ link });
    const chosen = link.dataset.unitGuests ?? (unitGroupId ? finder.unitGuests : undefined);
    const { unitCheckIn: checkIn, unitCheckOut: checkOut } = finder;
    const stay = checkIn && checkOut ? { checkIn, checkOut } : undefined;
    if (!unitGroupId && !unitItems && !chosen && !stay) return undefined;
    const guests = chosen ? Number(chosen) : undefined;
    return {
        ...(guests ? { guests } : {}),
        ...stay,
        items: unitItems
            ? JSON.parse(unitItems)
            : unitGroupId
              ? [{ groupId: unitGroupId, count: unitSaleMode === 'BED' ? (guests ?? 1) : 1 }]
              : []
    };
}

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
        const units = readConsultedUnits({ link });
        openListingContactPanel({
            origin: 'summary',
            focus: 'form',
            ...(units ? { units } : {})
        });
    });
}
