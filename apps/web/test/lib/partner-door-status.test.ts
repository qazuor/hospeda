/**
 * @file partner-door-status.test.ts
 * @description The Partner card says «Ya lo tenés» only when the listing really
 * is on the site.
 */

import { describe, expect, it } from 'vitest';
import { resolvePartnerDoorStatus } from '../../src/lib/partner-door-status';

const presence = (publicPage: 'visible' | 'hidden', carousel: 'visible' | 'hidden') => ({
    publicPage,
    carousel,
    moderated: false
});

describe('resolvePartnerDoorStatus', () => {
    it('a hidden listing is pending activation, never «Ya lo tenés»', () => {
        const status = resolvePartnerDoorStatus({
            partner: {},
            presence: presence('hidden', 'hidden')
        });
        expect(status?.labelKey).toBe('account.partner.statusPill.pendingActivation');
    });

    it('a listing on either surface keeps the default pill', () => {
        expect(
            resolvePartnerDoorStatus({ partner: {}, presence: presence('hidden', 'visible') })
        ).toBeNull();
    });

    it('revoked and moderated listings say so', () => {
        expect(
            resolvePartnerDoorStatus({
                partner: { revokedAt: '2026-01-01' },
                presence: presence('visible', 'visible')
            })?.labelKey
        ).toBe('account.partner.statusPill.revoked');
        expect(
            resolvePartnerDoorStatus({
                partner: {},
                presence: { ...presence('hidden', 'hidden'), moderated: true }
            })?.labelKey
        ).toBe('account.partner.statusPill.hidden');
    });
});
