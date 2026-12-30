import { UserBanInputSchema } from '@repo/schemas';
import { expect, it } from 'vitest';
import { banExpiry } from '@/features/users/utils/ban-expiry';

it('uses Argentina time independently of the browser time zone', () => {
    const previous = process.env.TZ;
    try {
        for (const zone of ['Asia/Tokyo', 'America/Los_Angeles']) {
            process.env.TZ = zone;
            const result = banExpiry({ value: '2099-03-01T09:30' });
            expect(result).toBe('2099-03-01T09:30:00-03:00');
            expect(new Date(result ?? '').toISOString()).toBe('2099-03-01T12:30:00.000Z');
        }
    } finally {
        if (previous === undefined) delete process.env.TZ;
        else process.env.TZ = previous;
    }
});

it('omits an empty date and rejects a past one', () => {
    expect(banExpiry({ value: '' })).toBeUndefined();
    expect(
        UserBanInputSchema.safeParse({
            reason: 'Motivo',
            expiresAt: banExpiry({ value: '2000-01-01T10:00' })
        }).success
    ).toBe(false);
});
