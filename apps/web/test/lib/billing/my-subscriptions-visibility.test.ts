import { describe, expect, it } from 'vitest';
import { shouldShowMySubscriptions } from '../../../src/lib/billing/my-subscription-state-lines';

describe('H2 own-subscriptions section visibility', () => {
    it.each([
        // read failed, own content, agreement, active trial, visible
        [false, false, false, false, true],
        [false, false, false, true, false],
        [false, false, true, false, false],
        [false, false, true, true, false],
        [false, true, false, false, true],
        [false, true, false, true, true],
        [false, true, true, false, true],
        [false, true, true, true, true],
        [true, false, false, false, true],
        [true, false, false, true, true],
        [true, false, true, false, true],
        [true, false, true, true, true],
        [true, true, false, false, true],
        [true, true, false, true, true],
        [true, true, true, false, true],
        [true, true, true, true, true]
    ])('failed=%s content=%s agreement=%s trial=%s renders=%s', (readFailed, hasOwnContent, hasAgreement, hasActiveTrial, expected) => {
        expect(
            shouldShowMySubscriptions({ readFailed, hasOwnContent, hasAgreement, hasActiveTrial })
        ).toBe(expected);
    });

    it.each([
        // own content, active trial, visible
        [false, false, false],
        [false, true, false],
        [true, false, true]
    ])('unread agreements, content=%s trial=%s renders=%s', (hasOwnContent, hasActiveTrial, expected) => {
        expect(
            shouldShowMySubscriptions({
                readFailed: false,
                hasOwnContent,
                hasAgreement: null,
                hasActiveTrial
            })
        ).toBe(expected);
    });
});
