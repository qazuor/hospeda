import { expect, it } from 'vitest';
import { chargeState } from '../../../../src/services/billing/insights/charge-status.js';

it.each([
    ['SUCCEEDED', 'PAID'],
    ['PARTIALLY_REFUNDED', 'PARTIALLY_REFUNDED'],
    ['REFUNDED', 'REFUNDED'],
    ['CHARGED_BACK', 'CHARGED_BACK'],
    ['PENDING', 'PENDING'],
    ['FAILED', 'FAILED']
])('maps provider status %s to %s', (status, state) => {
    expect(chargeState({ source: 'PROVIDER', status })).toBe(state);
});

it.each([
    ['REGISTERED', 'PAID'],
    ['AWAITING', 'MANUAL_AWAITING'],
    ['DECLARED_UNPAID', 'MANUAL_UNPAID']
])('maps manual status %s to %s', (status, state) => {
    expect(chargeState({ source: 'MANUAL', status })).toBe(state);
});

it('only labels pending rejections as retrying and prioritizes held loss and full refunds', () => {
    expect(chargeState({ source: 'PROVIDER', status: 'PENDING', rejected: true })).toBe('RETRYING');
    expect(chargeState({ source: 'PROVIDER', status: 'SUCCEEDED', rejected: true })).toBe('PAID');
    expect(chargeState({ source: 'PROVIDER', status: 'SUCCEEDED', lost: true })).toBe(
        'CHARGED_BACK'
    );
    expect(chargeState({ source: 'PROVIDER', status: 'PARTIALLY_REFUNDED', lost: true })).toBe(
        'CHARGED_BACK'
    );
    expect(chargeState({ source: 'MANUAL', status: 'REGISTERED', partiallyRefunded: true })).toBe(
        'PARTIALLY_REFUNDED'
    );
    expect(
        chargeState({
            source: 'MANUAL',
            status: 'REGISTERED',
            partiallyRefunded: true,
            fullyRefunded: true
        })
    ).toBe('REFUNDED');
    expect(chargeState({ source: 'MANUAL', status: 'SUCCEEDED' })).toBeNull();
});
