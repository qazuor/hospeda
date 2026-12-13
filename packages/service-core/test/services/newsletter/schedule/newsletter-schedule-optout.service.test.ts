import { NewsletterScheduleOptOutModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { generateScheduleOptOutToken } from '../../../../src/services/newsletter/newsletter-token.helpers.js';
import { NewsletterScheduleOptOutService } from '../../../../src/services/newsletter/schedule/newsletter-schedule-optout.service.js';

const subscriberId = '34285f50-b17d-4f15-bf3d-e0931ae78101';
const scheduleId = 'ca6b18f5-b23d-4b21-866c-8ec89c673bf0';
const actor = {
    id: '50d4eac3-3b60-4b91-a906-c51444678c23',
    roles: [RoleEnum.USER],
    permissions: []
};

it('reports a missing target and preserves the public name on repeated confirmation', async () => {
    const secret = 'fixture-key';
    const model = new NewsletterScheduleOptOutModel();
    const record = vi
        .spyOn(model, 'record')
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ inserted: true, publicName: 'Weekly' })
        .mockResolvedValueOnce({ inserted: false, publicName: 'Weekly' });
    const service = new NewsletterScheduleOptOutService({ model, secret });
    const token = generateScheduleOptOutToken({
        subscriberId,
        scheduleId,
        channel: 'email',
        secret
    });

    expect(await service.optOutByToken({ token })).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect(await service.optOutByToken({ token })).toEqual({
        data: { status: 'opted_out', publicName: 'Weekly' }
    });
    expect(await service.optOutByToken({ token })).toEqual({
        data: { status: 'already_opted_out', publicName: 'Weekly' }
    });
    expect(record.mock.calls).toEqual(
        Array.from({ length: 3 }, () => [{ subscriberId, scheduleId, channel: 'email' }])
    );
});

it('returns an empty list for a user without a subscription and scopes revert to that user', async () => {
    const model = new NewsletterScheduleOptOutModel();
    const list = vi.spyOn(model, 'listOwn').mockResolvedValue([]);
    const revert = vi.spyOn(model, 'revertOwn').mockResolvedValue(false);
    const service = new NewsletterScheduleOptOutService({ model });

    expect(await service.listOwn({ actor })).toEqual({ data: [] });
    expect(await service.revertOwn({ actor, scheduleId })).toMatchObject({
        error: { code: 'NOT_FOUND' }
    });
    expect(list.mock.calls).toEqual([[{ userId: actor.id }]]);
    expect(revert.mock.calls).toEqual([[{ userId: actor.id, scheduleId }]]);
});

it('requires schedule view permission before querying an opt-out count', async () => {
    const model = new NewsletterScheduleOptOutModel();
    const count = vi.spyOn(model, 'countBySchedule').mockResolvedValue(3);
    const service = new NewsletterScheduleOptOutService({ model });

    expect(await service.countBySchedule({ actor, scheduleId })).toMatchObject({
        error: { code: 'FORBIDDEN' }
    });
    expect(count.mock.calls).toEqual([]);
    expect(
        await service.countBySchedule({
            actor: { ...actor, permissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW] },
            scheduleId
        })
    ).toEqual({ data: 3 });
    expect(count.mock.calls).toEqual([[{ scheduleId }]]);
});
