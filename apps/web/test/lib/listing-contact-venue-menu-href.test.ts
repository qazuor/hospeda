/**
 * @file listing-contact-venue-menu-href.test.ts
 * @description HOS-3107: where the venue page's «Carta» links to.
 */
import { describe, expect, it } from 'vitest';
import { resolveVenueMenuHref } from '@/lib/listing-contact/listing-channels';

describe('resolveVenueMenuHref', () => {
    it.each([
        { kind: 'panel' } as const,
        { kind: 'none' } as const
    ])('links the own carta without an external menu ($kind)', (contactMode) => {
        expect(resolveVenueMenuHref({ contactMode, hasOwnCarta: true })).toBe('#venue-menu');
    });

    it('prefers the own carta over the external link', () => {
        const contactMode = { kind: 'menu', href: 'https://example.com/carta' } as const;

        expect(resolveVenueMenuHref({ contactMode, hasOwnCarta: true })).toBe('#venue-menu');
    });

    it('uses the external link when there is no own carta', () => {
        const contactMode = { kind: 'menu', href: 'https://example.com/carta' } as const;

        expect(resolveVenueMenuHref({ contactMode, hasOwnCarta: false })).toBe(contactMode.href);
    });

    it('is undefined with no carta at all', () => {
        expect(
            resolveVenueMenuHref({ contactMode: { kind: 'panel' }, hasOwnCarta: false })
        ).toBeUndefined();
    });
});
