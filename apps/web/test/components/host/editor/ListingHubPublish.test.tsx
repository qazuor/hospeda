import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ListingHubPublish } from '@/components/host/editor/ListingHubPublish.client';
import type { PublishAffordance } from '@/lib/publish/subscribe-button';

const PUBLISH_AFFORDANCE: PublishAffordance = {
    kind: 'publish',
    canPublish: true,
    startsTrial: true,
    trialDays: 30
};

describe('ListingHubPublish (HOS-2919)', () => {
    it('renders the Publicar button for a draft the server lets publish', () => {
        render(
            <ListingHubPublish
                listingId="venue-1"
                vertical="venue"
                locale="es"
                affordance={PUBLISH_AFFORDANCE}
            />
        );

        expect(screen.getByRole('button', { name: 'Publicar' })).toBeTruthy();
    });

    it('renders "Publicar de nuevo" for a listing taken down for billing', () => {
        render(
            <ListingHubPublish
                listingId="venue-1"
                vertical="venue"
                locale="es"
                affordance={PUBLISH_AFFORDANCE}
                republish
            />
        );

        expect(screen.getByRole('button', { name: 'Publicar de nuevo' })).toBeTruthy();
    });
});
