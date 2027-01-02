import { expect, it } from 'vitest';
import {
    addonVersionFormSchema,
    toAddonVersionDraft
} from '@/features/billing-addon-catalog/lib/addon-version-draft';

const draft = toAddonVersionDraft({ version: null, price: 100 });
const pathsOf = (value: unknown) =>
    addonVersionFormSchema.safeParse(value).error?.issues.map(({ path }) => path.join('.'));

it('names the blank price and the blank days at once (HOS-4619)', () => {
    const paths = pathsOf({ ...draft, price: '', validity: 'FIXED_DAYS', validityDays: '' });

    expect(paths).toContain('price');
    expect(paths).toContain('content.validityDays');
});

it('rejects a price too big to be stored exactly', () => {
    expect(pathsOf({ ...draft, price: '100000000000000000000' })).toContain('price');
});

it('accepts a complete version', () => {
    expect(addonVersionFormSchema.safeParse(draft).data?.price).toBe(100);
});
