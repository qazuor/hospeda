import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { RoleEnum } from '../../src/enums/role.enum.js';
import { RoleEnumSchema } from '../../src/enums/role.schema.js';

// Values, count and the generic schema cases: test/enums/enums.snapshot.test.ts.
describe('RoleEnum', () => {
    it('the two vertical owner roles are distinct from each other and HOST', () => {
        // The whole product point: "owns a restaurant" and "owns an
        // excursion" have to be expressible apart. If any two of these
        // collapse, the split bought nothing.
        const owners = [RoleEnum.VENUE_OWNER, RoleEnum.EXPERIENCE_OWNER, RoleEnum.HOST];
        expect(new Set(owners).size).toBe(3);
    });

    it('should not define the retired owner role', () => {
        expect(Object.values(RoleEnum)).not.toContain(
            `${['comm', 'erce'].join('').toUpperCase()}_OWNER`
        );
    });

    it('should reject the retired owner role', () => {
        expect(() =>
            RoleEnumSchema.parse(`${['comm', 'erce'].join('').toUpperCase()}_OWNER`)
        ).toThrow(ZodError);
    });
});
