import { describe, expect, it } from 'vitest';
import {
    computeProposalValidUntil,
    isProposalPastValidity,
    type ProposalStatusProposal,
    type ProposalStatusVersion,
    resolveProposalStatus
} from '../../../src/services/commercial-proposal/proposal-status.js';

/** 23:59:59 of 16 March in Argentina (UTC-3). */
const LAST_SECOND = new Date('2026-03-17T02:59:59.000Z');
/** 00:00 of 17 March in Argentina. */
const FIRST_EXPIRED = new Date('2026-03-17T03:00:00.000Z');

const issued: ProposalStatusVersion = {
    versionNumber: 1,
    status: 'ISSUED',
    validUntil: '2026-03-16'
};
const draft: ProposalStatusVersion = { versionNumber: 2, status: 'DRAFT', validUntil: null };

const clean: ProposalStatusProposal = { erasedAt: null, outcome: null };

const resolve = (
    proposal: Partial<ProposalStatusProposal>,
    versions: readonly ProposalStatusVersion[],
    now: Date
) => resolveProposalStatus({ proposal: { ...clean, ...proposal }, versions, now });

describe('computeProposalValidUntil (HOS-3272 AC-4.3)', () => {
    it('adds the days to the Argentine issue date, inclusive', () => {
        const validUntil = computeProposalValidUntil({
            issuedAt: new Date('2026-03-01T15:00:00.000Z'),
            validityDays: 15
        });

        expect(validUntil).toBe('2026-03-16');
    });

    it('takes the Argentine date, not the UTC one, at night', () => {
        const validUntil = computeProposalValidUntil({
            // 22:00 of 1 March in Argentina, already 2 March in UTC.
            issuedAt: new Date('2026-03-02T01:00:00.000Z'),
            validityDays: 15
        });

        expect(validUntil).toBe('2026-03-16');
    });

    it('crosses month and year ends', () => {
        const validUntil = computeProposalValidUntil({
            issuedAt: new Date('2026-12-31T15:00:00.000Z'),
            validityDays: 60
        });

        expect(validUntil).toBe('2027-03-01');
    });
});

describe('isProposalPastValidity (HOS-3272 AC-4.3)', () => {
    it('keeps the version valid through 23:59 and expires it at 00:00', () => {
        expect(isProposalPastValidity({ validUntil: '2026-03-16', now: LAST_SECOND })).toBe(false);
        expect(isProposalPastValidity({ validUntil: '2026-03-16', now: FIRST_EXPIRED })).toBe(true);
    });
});

describe('resolveProposalStatus (HOS-3272)', () => {
    const erasedAt = new Date('2028-01-01T00:00:00.000Z');

    it.each([
        ['CONVERTED over everything', { agreementId: 'a', erasedAt, outcome: 'ACCEPTED' }, [draft]],
        ['ERASED over a draft', { erasedAt, outcome: 'REJECTED' }, [issued, draft]],
        ['DRAFT over an answer', { outcome: 'ACCEPTED' }, [issued, draft]],
        ['ACCEPTED over expiry', { outcome: 'ACCEPTED' }, [issued]],
        ['REJECTED over expiry', { outcome: 'REJECTED' }, [issued]],
        ['EXPIRED without an answer', {}, [issued]]
    ] as const)('resolves %s', (title, proposal, versions) => {
        const { status } = resolve(proposal, versions, FIRST_EXPIRED);

        expect(status).toBe(title.split(' ')[0]);
    });

    it('is ISSUED on the last valid second and EXPIRED one second later (AC-4.3)', () => {
        expect(resolve({}, [issued], LAST_SECOND).status).toBe('ISSUED');
        expect(resolve({}, [issued], FIRST_EXPIRED).status).toBe('EXPIRED');
    });

    it('stays ACCEPTED before and after the validity ends (AC-4.9)', () => {
        const accepted = { outcome: 'ACCEPTED' } as const;

        expect(resolve(accepted, [issued], LAST_SECOND).status).toBe('ACCEPTED');
        expect(resolve(accepted, [issued], FIRST_EXPIRED).status).toBe('ACCEPTED');
    });

    it('returns to ISSUED or EXPIRED by date once the answer is cleared (AC-4.7)', () => {
        expect(resolve({ outcome: null }, [issued], LAST_SECOND).status).toBe('ISSUED');
        expect(resolve({ outcome: null }, [issued], FIRST_EXPIRED).status).toBe('EXPIRED');
    });

    it('judges expiry by the latest issued version, whatever the order', () => {
        const renewed = { versionNumber: 2, status: 'ISSUED', validUntil: '2026-04-30' } as const;

        const result = resolve({}, [renewed, issued], FIRST_EXPIRED);

        expect(result.status).toBe('ISSUED');
        expect(result.lastIssuedVersion).toBe(renewed);
    });

    it('shows the stored outcome only beside ERASED, and the last issued beside DRAFT', () => {
        expect(resolve({ erasedAt, outcome: 'ACCEPTED' }, [issued], LAST_SECOND)).toMatchObject({
            status: 'ERASED',
            showsOutcome: 'ACCEPTED'
        });
        expect(resolve({ outcome: 'ACCEPTED' }, [issued], LAST_SECOND).showsOutcome).toBeNull();
        expect(resolve({}, [issued, draft], LAST_SECOND).lastIssuedVersion).toBe(issued);
        expect(resolve({}, [draft], LAST_SECOND).lastIssuedVersion).toBeNull();
    });
});
