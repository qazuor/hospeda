/** HOS-4545 (A8.7, AC-19.3): an unanswered offer forbids starting a trial by any door. */
import { randomUUID } from 'node:crypto';
import type { CoverageResponse } from '@repo/billing-verticals-contract';
import { VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startTrial } from '../../src/trial/trial-start';
import { createInMemoryTrialStart } from './in-memory-trial-start';

const state = createInMemoryTrialStart();
const emit = vi.fn(async () => undefined);
const coverage = (covered: boolean): CoverageResponse => ({ covered, sources: [] });

const start = (userId: string, covered = false) =>
    startTrial({
        unitOfWork: state.unitOfWork,
        billing: { coverage: async () => coverage(covered) },
        clock: { now: () => new Date('2026-10-07T12:00:00.000Z') },
        emitCoverageChanged: emit,
        input: {
            userId,
            vertical: VerticalEnum.TOURIST,
            event: 'start_button_pressed',
            emailPseudonym: 'a'.repeat(64)
        }
    });

beforeEach(() => {
    state.reset();
    emit.mockClear();
    state.setActivationEvent(VerticalEnum.TOURIST, 'start_button_pressed');
    state.setTrialPlan(VerticalEnum.TOURIST, {
        planId: randomUUID(),
        planVersionId: randomUUID(),
        trialDays: 30
    });
    state.setSellableVersions(VerticalEnum.TOURIST, [
        {
            id: randomUUID(),
            planId: randomUUID(),
            vertical: VerticalEnum.TOURIST,
            rank: 10,
            sellable: true,
            current: true
        }
    ]);
});

describe('AC-19.3 the tourist start button while an offer is unanswered', () => {
    const blocked = async () => 'AGREEMENT_RESPONSE_REQUIRED' as const;

    it('writes no trial, no campaign and no coverage notice', async () => {
        state.setAgreementBlock(blocked);

        await expect(start(randomUUID())).resolves.toEqual({
            started: false,
            reason: 'AGREEMENT_RESPONSE_REQUIRED'
        });

        expect(state.trialRows.size).toBe(0);
        expect(state.campaigns).toEqual([]);
        expect(emit).not.toHaveBeenCalled();
    });

    it('leaves a trial already running as it was', async () => {
        const userId = randomUUID();
        await start(userId);
        const running = [...state.trialRows.values()];
        state.setAgreementBlock(blocked);

        await expect(start(userId)).resolves.toEqual({
            started: false,
            reason: 'USER_ALREADY_HAS_TRIAL_ROW'
        });

        expect([...state.trialRows.values()]).toEqual(running);
    });

    it('does not read the offer for a covered customer', async () => {
        const read = vi.fn(blocked);
        state.setAgreementBlock(read);

        await expect(start(randomUUID(), true)).resolves.toMatchObject({
            reason: 'ALREADY_COVERED'
        });

        expect(read).not.toHaveBeenCalled();
    });

    it('starts nothing when the offer cannot be read', async () => {
        state.setAgreementBlock(async () => {
            throw new Error('read failed');
        });

        await expect(start(randomUUID())).rejects.toThrow('read failed');

        expect(state.trialRows.size).toBe(0);
        expect(state.campaigns).toEqual([]);
        expect(emit).not.toHaveBeenCalled();
    });
});
