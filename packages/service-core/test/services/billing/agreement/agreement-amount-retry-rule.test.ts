import { describe, expect, it } from 'vitest';
import { decideAgreementAmountRetry } from '../../../../src/services/billing/agreement/agreement-amount-retry-rule.ts';

const OLD = 9_000;
const NEW = 6_000;
const THIRD = 7_500;

describe('AC-8.19 AC-8.12 the amount retry of an agreement decrease', () => {
    it.each([
        ['APPLYING', OLD, OLD, 'SEND'],
        ['APPLYING', OLD, NEW, 'NOTHING'],
        ['APPLYING', OLD, THIRD, 'DIVERGENCE'],
        ['FAILED', OLD, OLD, 'NOTHING'],
        ['FAILED', OLD, NEW, 'DIVERGENCE'],
        ['FAILED', OLD, THIRD, 'DIVERGENCE'],
        // Once applied, the amount in force is the new one.
        ['ACTIVE', NEW, OLD, 'DIVERGENCE'],
        ['ACTIVE', NEW, NEW, 'NOTHING'],
        ['ACTIVE', NEW, THIRD, 'DIVERGENCE'],
        // A later decrease or the end of the agreement already moved it.
        ['SUPERSEDED', THIRD, OLD, 'DIVERGENCE'],
        ['SUPERSEDED', THIRD, THIRD, 'NOTHING'],
        ['ENDED', null, OLD, 'DIVERGENCE'],
        ['APPLYING', null, OLD, 'DIVERGENCE']
    ] as const)('%s with %s in force and %s at the provider: %s', (versionStatus, activeAmountMinor, providerAmountMinor, expected) => {
        expect(
            decideAgreementAmountRetry({
                versionStatus,
                versionAmountMinor: NEW,
                activeAmountMinor,
                providerAmountMinor
            })
        ).toBe(expected);
    });
});
