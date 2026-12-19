import { describe, expect, it, vi } from 'vitest';
import { createNewsletterPartnerPresencePort } from '../../../src/services/newsletter/partner-presence-port';

const readKeys = vi.hoisted(() => vi.fn());
vi.mock('../../../src/services/partner-presence/partner-presence-read.service', () => ({
    readPartnerPresenceKeys: readKeys
}));

describe('newsletter partner presence port', () => {
    it('deduplicates owners and grants only the public-page key', async () => {
        readKeys.mockReset();
        readKeys.mockImplementation(async ({ userId }: { readonly userId: string }) => ({
            publicPage: userId === 'gold',
            carousel: true
        }));
        const port = createNewsletterPartnerPresencePort();

        const result = await port.goldOwnerIds({
            ownerUserIds: ['gold', 'silver', 'gold', 'carousel-only']
        });

        expect(result).toEqual(new Set(['gold']));
        expect(readKeys).toHaveBeenCalledTimes(3);
        expect(readKeys.mock.calls.map(([input]) => input.userId)).toEqual([
            'gold',
            'silver',
            'carousel-only'
        ]);
    });
});
