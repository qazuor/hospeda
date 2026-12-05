/**
 * HOS-2780 AC-6 (trial row of the 7.3 table) and AC-13a: `trial` facts become
 * `trial.started`, `trial.extended` and `trial.ended`; partners never emit `trial.*`.
 */
import { describe, expect, it } from 'vitest';
import { translateTrialFact } from '../../../../src/services/integration';
import { CAPTURED_AT, expectContractValid, fact, fakeReadPort } from './translator-test-kit';

const TRIAL_ID = 'e5f60718-293a-4b4c-9d5e-6f708192a3b4';
const USER_ID = 'a3e1c2d4-5b6f-4a7e-8c9d-0e1f2a3b4c5d';

const ACTIVE = {
    id: TRIAL_ID,
    user_id: USER_ID,
    vertical: 'accommodation',
    started_at: '2026-12-03T06:00:00-03:00',
    status: 'TRIAL_ACTIVE',
    ends_at: '2027-01-02T09:00:00+00:00'
};

const SUBJECT = { userId: USER_ID, vertical: 'accommodation' };

async function translate(input: Parameters<typeof fact>[0]) {
    return translateTrialFact({ fact: fact(input), laterFacts: [], read: fakeReadPort() });
}

describe('translateTrialFact', () => {
    it('INSERT of an active trial → trial.started at started_at', async () => {
        const drafts = await translate({
            tableName: 'trial',
            rowId: TRIAL_ID,
            op: 'INSERT',
            next: ACTIVE
        });
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'trial.started',
            occurredAt: new Date('2026-12-03T09:00:00.000Z'),
            subject: SUBJECT,
            naturalKey: `trial.started:${TRIAL_ID}`,
            data: {
                trialId: TRIAL_ID,
                startedAt: '2026-12-03T09:00:00.000Z',
                endsAt: '2027-01-02T09:00:00.000Z'
            }
        });
    });

    it('INSERT of a row born consumed (no clock) → nothing', async () => {
        const consumed = { ...ACTIVE, status: 'TRIAL_CONVERTED', started_at: null, ends_at: null };
        expect(
            await translate({ tableName: 'trial', rowId: TRIAL_ID, op: 'INSERT', next: consumed })
        ).toEqual([]);
    });

    it('ends_at moved later on an active trial → trial.extended', async () => {
        const next = { ...ACTIVE, ends_at: '2027-01-16T09:00:00+00:00' };
        const drafts = await translate({
            tableName: 'trial',
            rowId: TRIAL_ID,
            op: 'UPDATE',
            old: ACTIVE,
            next
        });
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'trial.extended',
            occurredAt: CAPTURED_AT,
            subject: SUBJECT,
            naturalKey: `trial.extended:${TRIAL_ID}:2027-01-16T09:00:00.000Z`,
            data: {
                trialId: TRIAL_ID,
                endsAt: '2027-01-16T09:00:00.000Z',
                previousEndsAt: '2027-01-02T09:00:00.000Z'
            }
        });
    });

    it('ends_at moved earlier → nothing (the contract has no shortening event)', async () => {
        const next = { ...ACTIVE, ends_at: '2026-12-20T09:00:00+00:00' };
        expect(
            await translate({
                tableName: 'trial',
                rowId: TRIAL_ID,
                op: 'UPDATE',
                old: ACTIVE,
                next
            })
        ).toEqual([]);
    });

    it('TRIAL_ACTIVE → TRIAL_EXPIRED → trial.ended (expired) at ends_at', async () => {
        const next = { ...ACTIVE, status: 'TRIAL_EXPIRED' };
        const drafts = await translate({
            tableName: 'trial',
            rowId: TRIAL_ID,
            op: 'UPDATE',
            old: ACTIVE,
            next
        });
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'trial.ended',
            occurredAt: new Date('2027-01-02T09:00:00.000Z'),
            subject: SUBJECT,
            naturalKey: `trial.ended:${TRIAL_ID}`,
            data: { trialId: TRIAL_ID, outcome: 'expired', endedAt: '2027-01-02T09:00:00.000Z' }
        });
    });

    it('TRIAL_ACTIVE → TRIAL_CONVERTED → trial.ended (converted) at the capture instant', async () => {
        const next = { ...ACTIVE, status: 'TRIAL_CONVERTED' };
        const drafts = await translate({
            tableName: 'trial',
            rowId: TRIAL_ID,
            op: 'UPDATE',
            old: ACTIVE,
            next
        });
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'trial.ended',
            occurredAt: CAPTURED_AT,
            subject: SUBJECT,
            naturalKey: `trial.ended:${TRIAL_ID}`,
            data: { trialId: TRIAL_ID, outcome: 'converted', endedAt: CAPTURED_AT.toISOString() }
        });
    });

    it('a change on a trial that was not active → nothing', async () => {
        const expired = { ...ACTIVE, status: 'TRIAL_EXPIRED' };
        const next = { ...expired, status: 'TRIAL_CONVERTED' };
        expect(
            await translate({
                tableName: 'trial',
                rowId: TRIAL_ID,
                op: 'UPDATE',
                old: expired,
                next
            })
        ).toEqual([]);
    });

    it('AC-13a: a partner trial never emits trial.*', async () => {
        const partner = { ...ACTIVE, vertical: 'partner' };
        expect(
            await translate({ tableName: 'trial', rowId: TRIAL_ID, op: 'INSERT', next: partner })
        ).toEqual([]);
        expect(
            await translate({
                tableName: 'trial',
                rowId: TRIAL_ID,
                op: 'UPDATE',
                old: partner,
                next: { ...partner, status: 'TRIAL_EXPIRED' }
            })
        ).toEqual([]);
    });

    it('the tourist vertical emits with its own subject vertical', async () => {
        const tourist = { ...ACTIVE, vertical: 'tourist' };
        const [draft] = await translate({
            tableName: 'trial',
            rowId: TRIAL_ID,
            op: 'INSERT',
            next: tourist
        });
        expect(expectContractValid(draft).subject).toEqual({
            userId: USER_ID,
            vertical: 'tourist'
        });
    });
});
