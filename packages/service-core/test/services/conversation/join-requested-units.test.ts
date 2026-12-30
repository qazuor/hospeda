import { describe, expect, it } from 'vitest';
import { joinRequestedUnits } from '../../../src/services/conversation/requested-units.js';

const line = (unitGroupId: string, count = 1, name = unitGroupId) => ({ unitGroupId, name, count });

describe('joinRequestedUnits (HOS-55)', () => {
    it('keeps the first name and the greater number of a repeated group, in order', () => {
        expect(
            joinRequestedUnits({
                lists: [[line('b', 2, 'Primera')], null, [line('a'), line('b', 5, 'Otra')]]
            })
        ).toEqual([line('b', 5, 'Primera'), line('a')]);
    });

    it('is null when there is none', () => {
        expect(joinRequestedUnits({ lists: [null, []] })).toBeNull();
    });

    it('leaves out the last ones over the 50 an inquiry admits', () => {
        const asked = Array.from({ length: 50 }, (_, index) => line(`g${index}`));

        const joined = joinRequestedUnits({ lists: [asked, [line('g0', 3), line('new')]] });

        expect(joined).toHaveLength(50);
        expect(joined?.[0]?.count).toBe(3);
        expect(joined?.some(({ unitGroupId }) => unitGroupId === 'new')).toBe(false);
    });
});
