import { expect, it } from 'vitest';
import { PermissionCategoryEnum, PermissionEnum } from '../../src/enums/permission.enum.js';
import { PERMISSION_TO_CATEGORY } from '../../src/utils/permission-grouping.js';

it.each([
    [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW, 'newsletter.schedule.view'],
    [PermissionEnum.NEWSLETTER_SCHEDULE_WRITE, 'newsletter.schedule.write'],
    [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE, 'newsletter.schedule.manage']
])('assigns %s to the dedicated newsletter schedule category', (permission, value) => {
    expect(permission).toBe(value);
    expect(PERMISSION_TO_CATEGORY[permission]).toBe(PermissionCategoryEnum.NEWSLETTER_SCHEDULE);
});
