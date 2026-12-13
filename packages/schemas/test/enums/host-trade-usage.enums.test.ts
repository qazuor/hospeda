import { describe, expect, it } from 'vitest';
import { HostTradeUsageChannelEnum } from '../../src/enums/host-trade-usage-channel.enum.js';
import { HostTradeUsageStatusEnum } from '../../src/enums/host-trade-usage-status.enum.js';

// ============================================================================
// HOS-376 T-001 — the three enums of the benefit-usage record.
//
// These three are a closed set on purpose: the usage record is the ONLY thing
// standing between a provider and a public reputation, so every value it can
// take has to be enumerable and reviewable. The values, their counts and the
// schemas' i18n messages are frozen by test/enums/enums.snapshot.test.ts; what
// stays here are the design decisions a snapshot update could erase silently.
// ============================================================================

describe('HostTradeUsageStatusEnum', () => {
    it('should NOT define an auto-confirmed state (silence never validates)', () => {
        // Deliberate: HOS-376 NG-2 rejected time-based auto-confirmation
        // because it turns silence into consent, which is the exact abuse
        // door the confirmation step exists to close. An elapsed request
        // becomes EXPIRED and counts for nothing.
        expect(Object.values(HostTradeUsageStatusEnum)).not.toContain('AUTO_CONFIRMED');
    });
});

describe('HostTradeUsageChannelEnum', () => {
    it('should keep EMAIL_LOOKUP distinguishable from the other two', () => {
        // The channel is not decoration: EMAIL_LOOKUP is the only path where
        // a provider names a host who never scanned anything, so it is the
        // one an admin audits for spray. Collapsing the three into a single
        // "manual" value would erase that signal.
        expect(HostTradeUsageChannelEnum.EMAIL_LOOKUP).not.toBe(
            HostTradeUsageChannelEnum.LINKED_SELECTOR
        );
        expect(HostTradeUsageChannelEnum.EMAIL_LOOKUP).not.toBe(HostTradeUsageChannelEnum.QR);
    });
});
