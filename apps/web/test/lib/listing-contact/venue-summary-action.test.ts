/**
 * @file venue-summary-action.test.ts
 * @description The venue card's primary action with an own carta (HOS-4527).
 */

import { describe, expect, it } from 'vitest';
import {
    type PriceCardAction,
    resolveVenueSummaryAction
} from '@/lib/listing-contact/price-card-action';

const VIEW_MENU = 'accommodations.detail.listingContact.bar.viewMenu';
const INQUIRE: PriceCardAction = { kind: 'inquire', labelKey: 'x.inquire' };
const EXTERNAL_MENU: PriceCardAction = {
    kind: 'menu',
    labelKey: VIEW_MENU,
    href: 'https://example.com/carta'
};

describe('resolveVenueSummaryAction', () => {
    it('makes «Ver carta» the primary action for a venue whose only carta is its own', () => {
        // Before HOS-4527 the card kept «Consultar» here and never offered the carta.
        expect(resolveVenueSummaryAction({ action: INQUIRE, ownCartaHref: '#venue-menu' })).toEqual(
            {
                primary: { kind: 'menu', labelKey: VIEW_MENU, href: '#venue-menu' }
            }
        );
    });

    it('leads with the own carta over a phone', () => {
        const phone: PriceCardAction = {
            kind: 'phone',
            labelKey: 'x.call',
            href: 'tel:+541100000000'
        };
        expect(resolveVenueSummaryAction({ action: phone, ownCartaHref: '#venue-menu' })).toEqual({
            primary: { kind: 'menu', labelKey: VIEW_MENU, href: '#venue-menu' }
        });
    });

    it('keeps the external menu link next to the own carta', () => {
        expect(
            resolveVenueSummaryAction({ action: EXTERNAL_MENU, ownCartaHref: '#venue-menu' })
        ).toEqual({
            primary: { kind: 'menu', labelKey: VIEW_MENU, href: '#venue-menu' },
            externalMenuHref: 'https://example.com/carta'
        });
    });

    it('keeps the resolved action when there is no own carta', () => {
        expect(resolveVenueSummaryAction({ action: INQUIRE })).toEqual({ primary: INQUIRE });
        expect(resolveVenueSummaryAction({ action: EXTERNAL_MENU })).toEqual({
            primary: EXTERNAL_MENU
        });
    });

    it('ignores an own carta href that is not an in-page anchor', () => {
        expect(
            resolveVenueSummaryAction({ action: INQUIRE, ownCartaHref: 'javascript:alert(1)' })
        ).toEqual({ primary: INQUIRE });
    });
});
