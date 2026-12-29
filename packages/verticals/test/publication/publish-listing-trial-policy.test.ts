import { PublicationStatusEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { publishListing } from '../../src/publication/publish-listing';
import { clock, emailPseudonym, event, listingId, makeHarness, userId, vertical } from './support';

function input(harness: ReturnType<typeof makeHarness>) {
    return {
        ...harness,
        clock,
        userId,
        vertical,
        listingId,
        event,
        emailPseudonym,
        correlationId: listingId
    };
}

describe('caller-specific trial prohibition (HOS-3373, AC-18.8)', () => {
    it('checks inside the lock after coverage, before counting or trial evaluation, and writes nothing', async () => {
        const harness = makeHarness({ covered: false, recordBillingCalls: true });
        const count = vi.fn(async () => 0);
        const trialPlan = vi.fn(async () => null);
        const blocked = vi.fn(async () => {
            expect(harness.calls).toEqual(['lock', 'read', 'coverage']);
            return true;
        });

        const result = await publishListing({
            ...input(harness),
            unitOfWork: {
                runLocked: (lock, work) =>
                    harness.unitOfWork.runLocked(lock, (tx) =>
                        work({ ...tx, countPublished: count, findTrialPlan: trialPlan })
                    )
            },
            trialStartBlocked: blocked
        });

        expect(result).toEqual({ published: false, reason: 'TRIAL_START_BLOCKED' });
        expect(blocked).toHaveBeenCalledTimes(1);
        expect(count).not.toHaveBeenCalled();
        expect(trialPlan).not.toHaveBeenCalled();
        expect(harness.calls).toEqual(['lock', 'read', 'coverage', 'commit']);
        expect(harness.getStatus()).toBe(PublicationStatusEnum.DRAFT);
        expect(harness.insertedRows).toEqual([]);
        expect(harness.statusWrites).toEqual([]);
        expect(harness.statusEvents).toEqual([]);
    });

    it('starts the trial when the caller permits it', async () => {
        const harness = makeHarness({ covered: false });
        const blocked = vi.fn(async () => false);
        expect(
            await publishListing({ ...input(harness), trialStartBlocked: blocked })
        ).toMatchObject({
            published: true,
            trialStarted: true
        });
        expect(blocked).toHaveBeenCalledTimes(1);
        expect(harness.getStatus()).toBe(PublicationStatusEnum.PUBLISHED);
    });

    it('keeps the normal panel behavior when no policy port is supplied', async () => {
        const harness = makeHarness({ covered: false });
        expect(await publishListing(input(harness))).toMatchObject({
            published: true,
            trialStarted: true
        });
        expect(harness.getStatus()).toBe(PublicationStatusEnum.PUBLISHED);
    });

    it('publishes with the coverage already read without asking the trial policy', async () => {
        const harness = makeHarness();
        const blocked = vi.fn(async () => true);
        expect(
            await publishListing({ ...input(harness), trialStartBlocked: blocked })
        ).toMatchObject({
            published: true,
            trialStarted: false
        });
        expect(blocked).not.toHaveBeenCalled();
        expect(harness.getStatus()).toBe(PublicationStatusEnum.PUBLISHED);
    });

    it('fails closed without writes if the policy read fails', async () => {
        const harness = makeHarness({ covered: false });
        await expect(
            publishListing({
                ...input(harness),
                trialStartBlocked: async () => {
                    throw new Error('policy unavailable');
                }
            })
        ).rejects.toThrow('policy unavailable');
        expect(harness.getStatus()).toBe(PublicationStatusEnum.DRAFT);
        expect(harness.insertedRows).toEqual([]);
        expect(harness.statusWrites).toEqual([]);
    });
});
