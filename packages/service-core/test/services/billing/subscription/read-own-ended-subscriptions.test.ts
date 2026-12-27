import { describe, expect, it } from 'vitest';
import { selectEndedSubscriptions } from '../../../../src/services/billing/subscription/read-own-ended-subscriptions';

const row = (subscriptionId: string, vertical: string, day: string) => ({
    subscriptionId,
    vertical,
    endedAt: new Date(`2026-11-${day}T12:00:00.000Z`),
    plan: { slug: `${vertical}-pro`, name: 'Pro' }
});

describe('selectEndedSubscriptions (P-124)', () => {
    it('keeps the most recent one per vertical and drops verticals with a live subscription', () => {
        const ended = [
            row('last', 'accommodation', '20'),
            row('live-elsewhere', 'venue', '18'),
            row('older', 'accommodation', '02')
        ];

        const shown = selectEndedSubscriptions({ ended, occupiedVerticals: ['venue'] });

        expect(shown.map(({ subscriptionId }) => subscriptionId)).toEqual(['last']);
    });
});
