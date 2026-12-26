import { describe, expect, it } from 'vitest';
import type { AgreementScopeLock } from '../../../../src/services/billing/agreement/agreement-scope-lock.ts';
import {
    childStepFor,
    type PayerTransition
} from '../../../../src/services/billing/agreement/payer-transition.ts';

const date = new Date('2026-12-26T12:00:00Z');
// Pure mapping never reads the proof; integration tests obtain it through the actual locks.
const scopeLock = {} as AgreementScopeLock;
const cases: readonly [PayerTransition, readonly string[], string, object][] = [
    [{ kind: 'ACTIVATED' }, ['PENDING_AUTHORIZATION'], 'ACTIVE', {}],
    [{ kind: 'ABANDONED' }, ['PENDING_AUTHORIZATION'], 'ABANDONED', {}],
    [
        { kind: 'CHARGE_DECLINED', scopeLock },
        ['PENDING_AUTHORIZATION', 'ACTIVE'],
        'CHARGE_DECLINED',
        {}
    ],
    [
        { kind: 'GRACE_ENTERED', graceStartedAt: date, graceEndsAt: date },
        ['ACTIVE'],
        'GRACE_PERIOD',
        { graceStartedAt: date, graceEndsAt: date }
    ],
    [
        { kind: 'GRACE_EXITED' },
        ['GRACE_PERIOD'],
        'ACTIVE',
        { graceStartedAt: null, graceEndsAt: null }
    ],
    [{ kind: 'SUSPENDED', cause: 'ARREARS' }, ['ACTIVE', 'GRACE_PERIOD'], 'SUSPENDED', {}],
    [{ kind: 'SUSPENDED', cause: 'CHARGEBACK' }, ['ACTIVE', 'GRACE_PERIOD'], 'SUSPENDED', {}],
    [
        { kind: 'REACTIVATED', target: 'ACTIVE', serviceEndsAt: null },
        ['SUSPENDED'],
        'ACTIVE',
        { graceStartedAt: null, graceEndsAt: null, serviceEndsAt: null }
    ],
    [
        { kind: 'REACTIVATED', target: 'CANCEL_SCHEDULED', serviceEndsAt: date },
        ['SUSPENDED'],
        'CANCEL_SCHEDULED',
        { graceStartedAt: null, graceEndsAt: null, serviceEndsAt: date }
    ],
    [
        { kind: 'CANCEL_SCHEDULED', serviceEndsAt: date },
        ['ACTIVE'],
        'CANCEL_SCHEDULED',
        { serviceEndsAt: date }
    ],
    [
        { kind: 'CANCELLED', cause: 'ARREARS', scopeLock },
        [
            'PENDING_AUTHORIZATION',
            'ACTIVE',
            'GRACE_PERIOD',
            'PAUSED',
            'SUSPENDED',
            'CANCEL_SCHEDULED'
        ],
        'CANCELLED',
        {}
    ],
    [
        { kind: 'SERVICE_END_MOVED', serviceEndsAt: date },
        ['CANCEL_SCHEDULED'],
        'CANCEL_SCHEDULED',
        { serviceEndsAt: date }
    ]
];

describe('S41-S50 child steps', () => {
    it.each(
        cases
    )('maps %j with exact origins, destination and columns', (transition, from, to, columns) => {
        expect(childStepFor(transition)).toEqual({ from, to, columns });
    });
});
