/**
 * @file guest-messages-token-receipt.test.ts
 * @description The anonymous guest thread (`guest/messages/[token].astro`) must decide the
 * «Leído por el anfitrión» receipt with the shared rule, not with a timestamp-presence check
 * (HOS-2779). Astro pages cannot be rendered via Vitest here, so the page source is asserted
 * together with the rule it must delegate to, for both the host-replied and the
 * guest-last-and-read cases.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shouldShowOwnerReadReceipt } from '../../src/lib/guest-thread';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/guest/messages/[token].astro'),
    'utf8'
);

describe('guest/messages/[token].astro receipt', () => {
    it('delegates the receipt decision to the shared rule with the thread messages', () => {
        expect(source).toMatch(
            /showOwnerReadReceipt\s*=\s*shouldShowOwnerReadReceipt\(\{[^}]*messages,[^}]*lastReadAtByOwner:\s*conversation\.lastReadAtByOwner/
        );
    });

    it('passes whether this is the latest page, so cursor pages show no receipt', () => {
        expect(source).toMatch(/isLatestPage:\s*cursor === undefined/);
    });

    it('renders the receipt only behind that decision', () => {
        expect(source).toMatch(/\{showOwnerReadReceipt && \(/);
        expect(source).not.toMatch(/showOwnerReadReceipt\s*=\s*Boolean\(/);
        expect(source).not.toMatch(/showOwnerReadReceipt\s*=\s*!!/);
    });

    it('the rule hides it below a host reply and shows it when the guest wrote last and was read', () => {
        const guest = { senderType: 'GUEST', createdAt: '2026-12-04T10:00:00Z' };
        const host = { senderType: 'OWNER', createdAt: '2026-12-04T11:00:00Z' };
        const readAt = '2026-12-04T12:00:00Z';

        expect(
            shouldShowOwnerReadReceipt({ messages: [guest, host], lastReadAtByOwner: readAt })
        ).toBe(false);
        expect(shouldShowOwnerReadReceipt({ messages: [guest], lastReadAtByOwner: readAt })).toBe(
            true
        );
    });
});
