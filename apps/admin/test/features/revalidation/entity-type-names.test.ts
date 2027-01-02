/** HOS-4623: every kind of content a cache record can name has a text in Spanish. */
import { RevalidationEntityTypeEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import es from '../../../../../packages/i18n/src/locales/es/revalidation.json';

it.each([
    ...RevalidationEntityTypeEnum.options,
    'billing_option',
    'host_trade_category',
    'manual',
    'partner_type',
    'plan_catalog',
    'platform_settings'
])('names %s', (type) => {
    expect(es.entityType).toHaveProperty(type);
});
