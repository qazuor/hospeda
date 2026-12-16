import { describe, expect, it } from 'vitest';
import {
    buildReferralClaimMarker,
    isReferralClaimFresh,
    isReferralRewardStuck,
    parseReferralClaimMarker,
    REFERRAL_CLAIM_STALE_MS
} from '../../../../src/services/billing/referral/referral-reward-claim';

const now = new Date('2026-10-14T12:00:00.000Z');

describe('referral claim markers (review H2, L3)', () => {
    it('round-trips a courtesy claim with its snapshot and nonce', () => {
        const claim = {
            kind: 'COURTESY' as const,
            subscriptionId: '0b6c4f0e-3a8d-4f6e-9a0b-2c1d3e4f5a6b',
            liveGrantId: '6f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f',
            liveGrantMonths: 2,
            nonce: 'n1'
        };
        expect(parseReferralClaimMarker(buildReferralClaimMarker(claim))).toEqual({
            inFlight: true,
            claim
        });
    });

    it('round-trips an S9 snapshot (no live grant)', () => {
        const claim = {
            kind: 'COURTESY' as const,
            subscriptionId: 's',
            liveGrantId: null,
            liveGrantMonths: 0,
            nonce: 'n2'
        };
        expect(buildReferralClaimMarker(claim)).toBe('IN_FLIGHT:COURTESY:s:none:0:n2');
        expect(parseReferralClaimMarker(buildReferralClaimMarker(claim)).claim).toEqual(claim);
    });

    it('round-trips a trial claim', () => {
        const claim = { kind: 'TRIAL' as const, vertical: 'venue', nonce: 'n3' };
        expect(parseReferralClaimMarker(buildReferralClaimMarker(claim)).claim).toEqual(claim);
    });

    it('two claims on the same target differ by their nonce', () => {
        const a = buildReferralClaimMarker({ kind: 'TRIAL', vertical: 'venue', nonce: 'a' });
        const b = buildReferralClaimMarker({ kind: 'TRIAL', vertical: 'venue', nonce: 'b' });
        expect(a).not.toBe(b);
    });

    it('a malformed in-flight value is in flight with no claim (resolved as stuck)', () => {
        expect(parseReferralClaimMarker('IN_FLIGHT:COURTESY:s')).toEqual({
            inFlight: true,
            claim: null
        });
    });

    it('a bank reason is not a claim', () => {
        expect(parseReferralClaimMarker('NO_SUBSCRIPTION')).toEqual({
            inFlight: false,
            claim: null
        });
        expect(parseReferralClaimMarker(null).inFlight).toBe(false);
    });

    it('freshness: younger than the stale age is fresh, at the age it is stale', () => {
        const marker = 'IN_FLIGHT:TRIAL:venue:n';
        const justBefore = new Date(now.getTime() - REFERRAL_CLAIM_STALE_MS + 1);
        const atAge = new Date(now.getTime() - REFERRAL_CLAIM_STALE_MS);
        expect(
            isReferralClaimFresh({ lastRefusalReason: marker, lastAttemptAt: justBefore, now })
        ).toBe(true);
        expect(isReferralClaimFresh({ lastRefusalReason: marker, lastAttemptAt: atAge, now })).toBe(
            false
        );
        expect(
            isReferralClaimFresh({ lastRefusalReason: 'NO_SUBSCRIPTION', lastAttemptAt: now, now })
        ).toBe(false);
    });

    it('a stuck reward is recognized', () => {
        expect(isReferralRewardStuck('STUCK_IN_FLIGHT:COURTESY:s:none:0:n')).toBe(true);
        expect(isReferralRewardStuck('IN_FLIGHT:COURTESY:s:none:0:n')).toBe(false);
        expect(isReferralRewardStuck(null)).toBe(false);
    });
});
