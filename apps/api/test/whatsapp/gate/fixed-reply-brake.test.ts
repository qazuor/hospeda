/**
 * Fixed-reply brake (HOS-2921 spec 6.2): one fixed reply per 10 minutes per
 * number. Runs on the reply window's in-process fallback (no Redis).
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
    createFixedReplyBrake,
    WHATSAPP_FIXED_REPLY_INTERVAL_MS
} from '../../../src/whatsapp/gate/fixed-reply-brake';
import { resetReplyWindowMemory } from '../../../src/whatsapp/linking/reply-window';

const T0 = new Date('2026-12-05T12:00:00Z');
const PHONE = '+5493442123456';
const at = (ms: number): Date => new Date(T0.getTime() + ms);

describe('createFixedReplyBrake', () => {
    afterEach(() => resetReplyWindowMemory());

    it('should use a 10 minute interval', () => {
        expect(WHATSAPP_FIXED_REPLY_INTERVAL_MS).toBe(600_000);
    });

    it('AC-3: should refuse a second claim 3 minutes later', async () => {
        const brake = createFixedReplyBrake();
        await brake.claim({ subject: PHONE, now: T0 });

        const second = await brake.claim({ subject: PHONE, now: at(3 * 60_000) });

        expect(second.first).toBe(false);
    });

    it('AC-4: should allow a claim every 10 minutes, with no total cap', async () => {
        const brake = createFixedReplyBrake();
        let granted = 0;

        for (let i = 0; i < 30; i += 1) {
            const { first } = await brake.claim({
                subject: PHONE,
                now: at(i * WHATSAPP_FIXED_REPLY_INTERVAL_MS)
            });
            if (first) granted += 1;
        }

        expect(granted).toBe(30);
    });

    it('should keep numbers apart', async () => {
        const brake = createFixedReplyBrake();
        await brake.claim({ subject: PHONE, now: T0 });

        const other = await brake.claim({ subject: '+5493442000000', now: T0 });

        expect(other.first).toBe(true);
    });

    it('AC-5: should win again after a release', async () => {
        const brake = createFixedReplyBrake();
        await brake.claim({ subject: PHONE, now: T0 });
        await brake.release({ subject: PHONE });

        expect((await brake.claim({ subject: PHONE, now: at(1_000) })).first).toBe(true);
    });
});
