import { describe, expect, it } from 'vitest';
import {
    type AgreementLinkFacts,
    type AgreementLinkRow,
    decideAgreementLinkDeadEnd,
    decideAgreementLinkState
} from '../../../../src/services/billing/agreement/agreement-link-precedence.js';

const now = new Date('2026-01-01T00:00:00.000Z');

function link(overrides: Partial<AgreementLinkRow> = {}): AgreementLinkRow {
    return {
        revokedAt: null,
        revokeReason: null,
        expiresAt: new Date('2026-02-01T00:00:00.000Z'),
        consumedAt: null,
        ...overrides
    };
}

function facts(overrides: Partial<AgreementLinkFacts> = {}): AgreementLinkFacts {
    return {
        link: link(),
        versionStatus: 'OFFERED',
        agreementStatus: 'OFFERED',
        paymentMethod: 'CARD',
        livePayerStatus: null,
        checkoutPending: false,
        ...overrides
    };
}

describe('decideAgreementLinkDeadEnd (AC-4.14 rows 1-6)', () => {
    it('row 1: an unknown token answers NOT_FOUND', () => {
        expect(decideAgreementLinkDeadEnd({ facts: facts({ link: null }), now })).toEqual({
            kind: 'NOT_FOUND'
        });
    });

    it('row 2: each revoke_reason maps to its cause', () => {
        const cases = [
            ['REGENERATED', 'REPLACED'],
            ['STAFF_REVOKED', 'REVOKED'],
            ['VERSION_CLOSED', 'VERSION_CLOSED'],
            ['ACTIVATED', 'USED']
        ] as const;
        for (const [reason, cause] of cases) {
            const result = decideAgreementLinkDeadEnd({
                facts: facts({ link: link({ revokedAt: now, revokeReason: reason }) }),
                now
            });
            expect(result).toEqual({ kind: 'GONE', cause });
        }
    });

    it('row 3: an expired link answers EXPIRED', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({ link: link({ expiresAt: new Date('2025-12-31T23:59:59.000Z') }) }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'EXPIRED' });
    });

    it('row 4: a consumed link with a non-pending live payer answers USED', () => {
        for (const status of ['ACTIVE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCEL_SCHEDULED']) {
            const result = decideAgreementLinkDeadEnd({
                facts: facts({
                    link: link({ consumedAt: now }),
                    livePayerStatus: status
                }),
                now
            });
            expect(result).toEqual({ kind: 'GONE', cause: 'USED' });
        }
    });

    it('row 5: a version or agreement that is not OFFERED answers VERSION_CLOSED', () => {
        expect(
            decideAgreementLinkDeadEnd({
                facts: facts({ versionStatus: 'ACTIVE' }),
                now
            })
        ).toEqual({ kind: 'GONE', cause: 'VERSION_CLOSED' });
        expect(
            decideAgreementLinkDeadEnd({
                facts: facts({ agreementStatus: 'ENDED' }),
                now
            })
        ).toEqual({ kind: 'GONE', cause: 'VERSION_CLOSED' });
    });

    it('row 6: a consumed link with no live payer answers USED', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({ link: link({ consumedAt: now }), livePayerStatus: null }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'USED' });
    });

    it('returns null for a live, unconsumed link', () => {
        expect(decideAgreementLinkDeadEnd({ facts: facts(), now })).toBeNull();
    });

    it('returns null for a consumed link whose payer is still pending', () => {
        expect(
            decideAgreementLinkDeadEnd({
                facts: facts({
                    link: link({ consumedAt: now }),
                    livePayerStatus: 'PENDING_AUTHORIZATION'
                }),
                now
            })
        ).toBeNull();
    });

    it('pairs: revoked wins over expired', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({
                link: link({
                    revokedAt: now,
                    revokeReason: 'REGENERATED',
                    expiresAt: new Date('2025-01-01T00:00:00.000Z')
                })
            }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'REPLACED' });
    });

    it('pairs: expired wins over consumed', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({
                link: link({ expiresAt: new Date('2025-01-01T00:00:00.000Z'), consumedAt: now }),
                livePayerStatus: 'ACTIVE'
            }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'EXPIRED' });
    });

    it('pairs: revoked by ACTIVATED with a live payer answers USED (revocation first)', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({
                link: link({ revokedAt: now, revokeReason: 'ACTIVATED', consumedAt: now }),
                livePayerStatus: 'ACTIVE'
            }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'USED' });
    });

    it('row 2 edge: a revoked link with no reason answers the neutral REVOKED', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({ link: link({ revokedAt: now, revokeReason: null }) }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'REVOKED' });
    });

    it('row 3 edge: a link that expires exactly now is already EXPIRED (<= not <)', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({ link: link({ expiresAt: now }) }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'EXPIRED' });
    });

    it('row 3 edge: a link that expires a moment after now is still alive', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({ link: link({ expiresAt: new Date(now.getTime() + 1) }) }),
            now
        });
        expect(result).toBeNull();
    });

    it('pairs: row 4 (USED) wins over row 5 (VERSION_CLOSED)', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({
                link: link({ consumedAt: now }),
                versionStatus: 'ACTIVE',
                livePayerStatus: 'ACTIVE'
            }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'USED' });
    });

    it('pairs: row 5 (VERSION_CLOSED) wins over row 6 (USED)', () => {
        const result = decideAgreementLinkDeadEnd({
            facts: facts({
                link: link({ consumedAt: now }),
                versionStatus: 'ACTIVE',
                livePayerStatus: null
            }),
            now
        });
        expect(result).toEqual({ kind: 'GONE', cause: 'VERSION_CLOSED' });
    });
});

describe('decideAgreementLinkState (AC-4.14 rows 7-9 and MANUAL)', () => {
    it('row 7: a refused dry run answers BLOCKED', () => {
        expect(decideAgreementLinkState({ facts: facts(), blocked: true })).toBe('BLOCKED');
    });

    it('pairs: row 7 (BLOCKED) wins over row 8 (CHECKOUT_PENDING)', () => {
        expect(
            decideAgreementLinkState({ facts: facts({ checkoutPending: true }), blocked: true })
        ).toBe('BLOCKED');
    });

    it('pairs: MANUAL wins over row 7 (BLOCKED) and still answers MANUAL_PAYMENT_DUE', () => {
        expect(
            decideAgreementLinkState({
                facts: facts({ paymentMethod: 'MANUAL', livePayerStatus: 'PENDING_AUTHORIZATION' }),
                blocked: true
            })
        ).toBe('MANUAL_PAYMENT_DUE');
    });

    it('row 8: a pending checkout answers CHECKOUT_PENDING', () => {
        expect(
            decideAgreementLinkState({ facts: facts({ checkoutPending: true }), blocked: false })
        ).toBe('CHECKOUT_PENDING');
    });

    it('row 9: otherwise answers AUTHORIZABLE', () => {
        expect(decideAgreementLinkState({ facts: facts(), blocked: false })).toBe('AUTHORIZABLE');
    });

    it('MANUAL with a pending payer answers MANUAL_PAYMENT_DUE', () => {
        expect(
            decideAgreementLinkState({
                facts: facts({ paymentMethod: 'MANUAL', livePayerStatus: 'PENDING_AUTHORIZATION' }),
                blocked: false
            })
        ).toBe('MANUAL_PAYMENT_DUE');
    });

    it('MANUAL without a pending payer answers EXPIRED (window passed)', () => {
        expect(
            decideAgreementLinkState({
                facts: facts({ paymentMethod: 'MANUAL', livePayerStatus: null }),
                blocked: false
            })
        ).toEqual({ gone: 'EXPIRED' });
        expect(
            decideAgreementLinkState({
                facts: facts({ paymentMethod: 'MANUAL', livePayerStatus: 'ACTIVE' }),
                blocked: false
            })
        ).toEqual({ gone: 'EXPIRED' });
    });
});
