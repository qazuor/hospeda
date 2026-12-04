/**
 * @file venue-price-card-phone-click.test.ts
 * @description HOS-2768: on a venue page, the «Llamar» button of the price card
 * recorded no `PHONE_CLICK`. The tracker (`VenueInteractionTracker`) only counts
 * elements carrying `data-interaction-kind`, and that link had none. The other
 * two phone links of the page did. The venue's socials in the channels panel
 * had the same gap (Instagram and web, counted from the contact block only).
 *
 * The `.astro` card cannot be rendered here, so its wiring is asserted on the
 * source; the resolvers are pure and run for real.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EntityInteractionKindEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildVenueChannels } from '@/lib/listing-contact/listing-channels';
import { resolvePriceCardAction } from '@/lib/listing-contact/price-card-action';

const src = (path: string) => readFileSync(resolve(__dirname, '../../../src', path), 'utf8');

describe('price card phone CTA carries its interaction kind (HOS-2768)', () => {
    it('puts the given kind on a direct phone action', () => {
        // Act
        const action = resolvePriceCardAction({
            phoneHref: 'tel:+5493442123456',
            interactionKinds: { phone: EntityInteractionKindEnum.PHONE_CLICK }
        });

        // Assert
        expect(action).toMatchObject({ kind: 'phone', interactionKind: 'PHONE_CLICK' });
    });

    it('leaves the action untracked when the caller names no kind (accommodation, experience)', () => {
        const action = resolvePriceCardAction({ phoneHref: 'tel:+5493442123456' });
        expect(action.kind).toBe('phone');
        expect('interactionKind' in action).toBe(false);
    });

    it('does not invent a kind for a channel the caller did not map', () => {
        const action = resolvePriceCardAction({
            menuHref: 'https://example.com/carta.pdf',
            interactionKinds: { phone: EntityInteractionKindEnum.PHONE_CLICK }
        });
        expect(action.kind).toBe('menu');
        expect('interactionKind' in action).toBe(false);
    });

    it('renders the kind on the card link', () => {
        expect(src('components/listing/contact/ListingPriceCard.astro')).toContain(
            'data-interaction-kind={direct.interactionKind}'
        );
    });

    it('is wired by the venue summary, which is the page the tracker runs on', () => {
        const summary = src('components/venue/VenueSummary.astro');
        expect(summary).toMatch(
            /interactionKinds:\s*\{\s*phone:\s*EntityInteractionKindEnum\.PHONE_CLICK\s*\}/
        );
    });
});

describe('venue channels panel counts its socials (HOS-2768)', () => {
    it('gives Instagram and the website their kinds, and other networks none', () => {
        // Act
        const channels = buildVenueChannels({
            socialNetworks: {
                instagram: 'https://instagram.com/bar',
                website: 'https://bar.example.com',
                tiktok: 'https://tiktok.com/@bar'
            }
        });

        // Assert
        const kinds = Object.fromEntries(
            channels.map((channel) => [channel.network, channel.interactionKind])
        );
        expect(kinds).toEqual({
            instagram: 'INSTAGRAM_CLICK',
            tiktok: undefined,
            website: 'WEBSITE_CLICK'
        });
    });

    it('renders the kind on each panel link', () => {
        expect(src('components/listing/contact/ListingChannelsPanel.client.tsx')).toContain(
            'data-interaction-kind={channel.interactionKind}'
        );
    });
});
