import { SUBSCRIPTION_STATUSES } from '@repo/db';
import { describe, expect, it } from 'vitest';
import {
    type AgreementSubscriptionState,
    childDisagrees,
    mapPayerStatus,
    terminalTargetFor
} from '../../../../src/services/billing/agreement/map-payer-status.ts';

const date = new Date('2026-12-26T12:00:00Z');
const state = (status: AgreementSubscriptionState['status']): AgreementSubscriptionState => ({
    status,
    serviceEndsAt: date,
    graceStartedAt: date,
    graceEndsAt: date
});
const terminals = ['CANCELLED', 'ABANDONED', 'CHARGE_DECLINED'] as const;

describe('payer status mapping (AC-6.4, AC-6.14)', () => {
    it.each(SUBSCRIPTION_STATUSES)('maps %s and compares only its owned columns', (status) => {
        const payer = state(status);
        const expected = mapPayerStatus(payer);
        if (status === 'PAUSED') {
            expect(expected).toEqual({
                supported: false,
                reason: 'AGREEMENT_PAYER_STATE_UNSUPPORTED'
            });
            expect(childDisagrees({ payer, child: payer })).toBe(true);
            return;
        }
        const columns =
            status === 'GRACE_PERIOD'
                ? { graceStartedAt: date, graceEndsAt: date }
                : status === 'CANCEL_SCHEDULED'
                  ? { serviceEndsAt: date }
                  : {};
        expect(expected).toEqual({ supported: true, status, columns });
        expect(childDisagrees({ payer, child: { ...payer, serviceEndsAt: new Date(date) } })).toBe(
            false
        );
        for (const key of ['serviceEndsAt', 'graceStartedAt', 'graceEndsAt'] as const) {
            expect(childDisagrees({ payer, child: { ...payer, [key]: null } })).toBe(
                key in columns
            );
        }
        expect(
            childDisagrees({ payer, child: state(status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE') })
        ).toBe(true);
    });

    it.each(
        terminals
    )('agrees with every terminal child under %s and repairs every live state', (status) => {
        for (const childStatus of SUBSCRIPTION_STATUSES) {
            const terminal = terminals.some((candidate) => candidate === childStatus);
            expect(childDisagrees({ payer: state(status), child: state(childStatus) })).toBe(
                !terminal
            );
            expect(terminalTargetFor(state(status), state(childStatus))).toBe(
                status === 'ABANDONED' && childStatus !== 'PENDING_AUTHORIZATION'
                    ? 'CANCELLED'
                    : status
            );
        }
    });

    it('refuses nonterminal repair targets', () => {
        expect(() => terminalTargetFor(state('ACTIVE'), state('ACTIVE'))).toThrow(
            'Terminal payer required'
        );
    });
});
