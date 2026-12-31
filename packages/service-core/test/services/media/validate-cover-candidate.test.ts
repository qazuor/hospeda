import type { DrizzleClient } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import { validateCoverCandidate } from '../../../src/services/media/validate-cover-candidate';

describe('validateCoverCandidate', () => {
    it('waits for the listing lock before reading the latest state in the same transaction', async () => {
        let releaseLock: (() => void) | undefined;
        const lock = new Promise<void>((resolve) => {
            releaseLock = resolve;
        });
        const execute = vi.fn(() => lock);
        const tx = { execute } as unknown as DrizzleClient;
        let moderationState = 'APPROVED';
        const findOwnedPhoto = vi.fn(async () => ({ state: 'visible', moderationState }));

        const result = validateCoverCandidate({
            tx,
            listingId: 'listing-id',
            findOwnedPhoto,
            notFoundMessage: 'Photo not found'
        });
        expect(execute).toHaveBeenCalledOnce();
        expect(findOwnedPhoto).not.toHaveBeenCalled();

        moderationState = 'REJECTED';
        releaseLock?.();
        await expect(result).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        expect(findOwnedPhoto).toHaveBeenCalledExactlyOnceWith(tx);
    });
});
