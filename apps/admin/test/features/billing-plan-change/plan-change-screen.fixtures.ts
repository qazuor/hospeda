import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

export const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const currentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const targetId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const inspection = {
    status: 'ACTIVE',
    billingOptionId: currentId,
    subject: { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', displayName: 'Cliente Uno' },
    currentPlan: { planName: 'Professional', planSlug: 'owner-pro', cycle: 'monthly' }
};
export const option = (
    billingOptionId: string,
    planName: string,
    current: boolean,
    planSlug = 'owner-pro',
    amountMinor = 10000,
    direction: 'UP' | 'DOWN' = 'DOWN'
) => ({
    billingOptionId,
    planId: crypto.randomUUID(),
    planVersionId: crypto.randomUUID(),
    planName,
    planSlug,
    cycle: 'monthly',
    amountMinor,
    currency: 'ARS',
    current,
    direction: current ? 'NONE' : direction,
    timing: current ? null : direction === 'DOWN' ? 'PERIOD_END' : 'IMMEDIATE'
});
/** A preview that leaves nothing to choose, which is what most changes answer. */
export const nothingToChoose = {
    outcome: 'DOWNGRADE',
    amountMinor: 20000,
    effectiveAt: '2026-12-01T03:00:00.000Z',
    listingsToUnpublish: 0
};
/** Presses a screen button once the read of what is left over let it be pressed. */
export async function press(name: string) {
    const button = screen.getByRole('button', { name });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
}
