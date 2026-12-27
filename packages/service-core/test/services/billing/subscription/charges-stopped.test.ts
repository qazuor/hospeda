import { describe, expect, it } from 'vitest';
import { resolveChargesStopped } from '../../../../src/services/billing/subscription/charges-stopped';

const card = { cardPayer: true, addonTargets: 0, addonCalls: [] } as const;

describe('P-017 resolveChargesStopped', () => {
    it.each([
        ['ALREADY_CANCELLED', true],
        ['CONFIRMED', true],
        ['SENT_UNCONFIRMED', false],
        ['NOTICE_PENDING', false],
        ['CALL_FAILED', false],
        [undefined, false]
    ] as const)('a card subscription whose provider answered %s: %s', (principalOutcome, expected) => {
        expect(resolveChargesStopped({ ...card, principalOutcome })).toBe(expected);
    });

    it('a manual payer has nothing to stop at the provider', () => {
        expect(resolveChargesStopped({ ...card, cardPayer: false })).toBe(true);
    });

    it.each([
        ['every add-on already cancelled', 1, ['NOT_NEEDED'], true],
        ['one add-on still waiting', 2, ['NOT_NEEDED', 'NOTICE_PENDING'], false],
        ['an add-on sent but not told as confirmed', 1, ['SENT'], false],
        ['an add-on that was never reached', 1, [], false]
    ] as const)('with %s', (_label, addonTargets, addonCalls, expected) => {
        expect(
            resolveChargesStopped({
                cardPayer: true,
                principalOutcome: 'ALREADY_CANCELLED',
                addonTargets,
                addonCalls
            })
        ).toBe(expected);
    });
});
