import es from '@repo/i18n/locales/es/revalidation.json';
import { RevalidationEntityTypeEnum } from '@repo/schemas';
import { expect, it } from 'vitest';

it('names every kind of content the cache screen can show (HOS-4619)', () => {
    expect(Object.keys(es.entityType)).toEqual(
        expect.arrayContaining([...RevalidationEntityTypeEnum.options])
    );
});
