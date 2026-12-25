import { WhatsAppSpendAlertSettingsSchema } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    ensureWhatsAppSpendAlertSetting,
    INITIAL_WHATSAPP_SPEND_ALERT
} from '../../src/data-migrations/0256-hos-3020-whatsapp-spend-alert-setting.js';

/** A db whose insert returns `rows`, recording the conflict clause. */
function fakeDb(rows: unknown[]) {
    const onConflictDoNothing = vi.fn(() => ({ returning: async () => rows }));
    const db = { insert: () => ({ values: () => ({ onConflictDoNothing }) }) };
    return {
        db: db as unknown as Parameters<typeof ensureWhatsAppSpendAlertSetting>[0]['db'],
        onConflictDoNothing
    };
}

describe('0256 whatsapp spend alert setting', () => {
    it('seeds a valid setting with the owner thresholds and no prices', () => {
        const value = WhatsAppSpendAlertSettingsSchema.parse(INITIAL_WHATSAPP_SPEND_ALERT);

        expect(value.thresholdsMicroUsd).toEqual([5_000_000, 10_000_000, 50_000_000]);
        expect(value.pricesMicroUsd).toEqual({});
    });

    it('never overwrites a stored value (AC-10)', async () => {
        const { db, onConflictDoNothing } = fakeDb([]);

        expect(await ensureWhatsAppSpendAlertSetting({ db })).toBe(false);
        expect(onConflictDoNothing).toHaveBeenCalledOnce();
    });
});
