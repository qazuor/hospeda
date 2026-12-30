import { VerticalEnum } from '@repo/schemas';
import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PhotoReviewCard } from '@/features/moderation-queue/components/PhotoReviewCard';
import { renderWithProviders } from '../../helpers/render-with-providers';

it('explains the effect of approval only for a proposed cover', () => {
    const person = { id: 'owner', displayName: 'Owner' };
    const item = {
        id: 'photo',
        vertical: VerticalEnum.VENUE,
        url: 'https://example.test/photo.jpg',
        alt: null,
        caption: null,
        createdAt: '2026-12-20T12:00:00Z',
        owner: person,
        uploadedBy: null,
        listing: { id: 'venue', name: 'Venue', slug: 'venue' }
    } as const;
    const { rerender } = renderWithProviders(<PhotoReviewCard item={item} />);
    const label = 'admin-pages.photoQueue.coverProposal';
    expect(screen.queryByText(label)).toBeNull();
    rerender(<PhotoReviewCard item={{ ...item, isCoverProposal: true }} />);
    expect(screen.getByText(label)).toBeInTheDocument();
});
