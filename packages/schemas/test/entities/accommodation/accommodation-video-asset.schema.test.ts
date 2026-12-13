import { describe, expect, it } from 'vitest';
import {
    AccommodationHostedVideoPublicSchema,
    AccommodationPublicCardSchema,
    AccommodationVideoModerationBodySchema
} from '../../../src/entities/accommodation/index.js';

describe('accommodation video asset schemas (HOS-2033)', () => {
    it('requires a reason to reject a video', () => {
        expect(
            AccommodationVideoModerationBodySchema.safeParse({ decision: 'REJECTED' }).success
        ).toBe(false);
        expect(
            AccommodationVideoModerationBodySchema.safeParse({
                decision: 'REJECTED',
                rejectionReason: 'Audio no permitido'
            }).success
        ).toBe(true);
        expect(
            AccommodationVideoModerationBodySchema.safeParse({ decision: 'APPROVED' }).success
        ).toBe(true);
    });

    it('public projection carries no moderation or processing state', () => {
        const parsed = AccommodationHostedVideoPublicSchema.parse({
            id: '6f1c8b2e-5a43-4f3a-9d3e-0c9b6d0a1111',
            durationSeconds: 30,
            width: 1280,
            height: 720,
            playbackUrl: 'https://res.cloudinary.com/x/video.mp4',
            posterUrl: 'https://res.cloudinary.com/x/poster.jpg',
            moderationState: 'PENDING'
        });
        expect(parsed).not.toHaveProperty('moderationState');
    });

    it('card tier never carries the hosted video', () => {
        expect(Object.keys(AccommodationPublicCardSchema.shape)).not.toContain('hostedVideo');
    });
});
