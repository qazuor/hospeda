import { describe, expect, it } from 'vitest';
import { resolveAgreementEndModes } from '../../../../src/services/billing/agreement/agreement-end-modes.js';

const BOTH = ['SCHEDULED', 'IMMEDIATE'];

describe('AC-8.8 the end-mode matrix', () => {
    it.each([
        ['ACTIVE', 'ACTIVE', BOTH],
        ['ACTIVE', 'CANCEL_SCHEDULED', BOTH],
        ['ACTIVE', 'GRACE_PERIOD', ['IMMEDIATE']],
        ['ACTIVE', 'SUSPENDED', ['IMMEDIATE']],
        ['ACTIVE', 'PENDING_AUTHORIZATION', []],
        ['ACTIVE', 'PAUSED', []],
        ['ACTIVE', 'CANCELLED', []],
        ['ACTIVE', null, []],
        ['OFFERED', 'PENDING_AUTHORIZATION', []],
        ['OFFERED', 'ACTIVE', []],
        ['OFFERED', null, []],
        ['ENDED', null, []],
        ['WITHDRAWN', null, []]
    ] as const)('%s agreement with a %s payer', (agreementStatus, payerStatus, expected) => {
        expect(resolveAgreementEndModes({ agreementStatus, payerStatus })).toEqual(expected);
    });
});
