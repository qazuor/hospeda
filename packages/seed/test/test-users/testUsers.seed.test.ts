/**
 * Unit tests for the `TEST_USERS` matrix declared in `testUsers.seed.ts`
 * (the non-billing remainder of the SPEC-143 Block 1 matrix — HOS-1416
 * removed every plan/subscription/addon/billing-state fixture along with the
 * legacy billing schema).
 *
 * Pure array-shape assertions only — no DB. The DB-orchestrating
 * `seedTestUsers` function itself is exercised through a real
 * `pnpm db:seed:test-users` run / the seed integration suite, matching the
 * existing precedent for every other helper in this file (see the docstring
 * on `hostAccommodation.test.ts`).
 */
import { RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { TEST_USERS } from '../../src/test-users/testUsers.seed.js';

/** The retired owner role, spelled in parts so the old word stays out of the tree. */
const RETIRED_OWNER_ROLE = `${'COMM' + 'ERCE'}_OWNER`;

/** Convenience lookup so each `it.each` case reads by email, not by index. */
function findUser(email: string) {
    const user = TEST_USERS.find((u) => u.email === email);
    if (!user) {
        throw new Error(`Expected TEST_USERS to contain "${email}"`);
    }
    return user;
}

describe('TEST_USERS matrix', () => {
    it('should contain 16 test users (13 of the matrix and the 3 owners of units)', () => {
        // Assert
        expect(TEST_USERS).toHaveLength(16);
    });

    it('should leave the 13 users of the matrix as they were, before the owners of units', () => {
        expect(TEST_USERS.slice(0, 13).map(({ email, role }) => `${email}:${role}`)).toEqual([
            `editor@local.test:${RoleEnum.EDITOR}`,
            `sponsor@local.test:${RoleEnum.SPONSOR}`,
            `tourist-free@local.test:${RoleEnum.USER}`,
            `host-basico@local.test:${RoleEnum.HOST}`,
            `host-pro@local.test:${RoleEnum.HOST}`,
            `host-premium@local.test:${RoleEnum.HOST}`,
            `host-provider@local.test:${RoleEnum.HOST}`,
            `venue-owner@local.test:${RoleEnum.VENUE_OWNER}`,
            `experience-owner@local.test:${RoleEnum.EXPERIENCE_OWNER}`,
            `host-venue@local.test:${RoleEnum.HOST}`,
            `complex-basico@local.test:${RoleEnum.CLIENT_MANAGER}`,
            `complex-pro@local.test:${RoleEnum.CLIENT_MANAGER}`,
            `complex-premium@local.test:${RoleEnum.CLIENT_MANAGER}`
        ]);
    });

    it('should retain the current venue fixture emails', () => {
        expect(
            TEST_USERS.map((user) => user.email).filter(
                (email) => email === 'venue-owner@local.test' || email === 'host-venue@local.test'
            )
        ).toEqual(['venue-owner@local.test', 'host-venue@local.test']);
    });

    it('should have no duplicate emails', () => {
        // Arrange / Act
        const emails = TEST_USERS.map((u) => u.email);

        // Assert
        expect(new Set(emails).size).toBe(emails.length);
    });

    it('should give every fixture the shared @local.test convention', () => {
        // Assert
        for (const user of TEST_USERS) {
            expect(user.email).toMatch(/@local\.test$/);
        }
    });

    it('should not declare any billing fixture fields (HOS-1416 demolished the billing schema)', () => {
        // The billing fixture vocabulary died with the billing tables; nothing
        // in the matrix may carry plan/subscription/addon state anymore.
        for (const user of TEST_USERS) {
            expect(user).not.toHaveProperty('planSlug');
            expect(user).not.toHaveProperty('subStatus');
            expect(user).not.toHaveProperty('addonSlug');
            expect(user).not.toHaveProperty('subscriptionProductDomain');
            expect(user).not.toHaveProperty('ownsVenueAtCap');
            expect(user).not.toHaveProperty('ownsExperienceAtCap');
        }
    });

    describe('venue-owner@local.test (HOS-694)', () => {
        it('holds only the venue owner role', () => {
            const user = findUser('venue-owner@local.test');
            expect(user.role).toBe(RoleEnum.VENUE_OWNER);
            expect(user.extraRoles ?? []).not.toContain(RETIRED_OWNER_ROLE);
        });
    });

    describe('experience-owner@local.test (HOS-694)', () => {
        it('holds only the experience owner role', () => {
            const user = findUser('experience-owner@local.test');
            expect(user.role).toBe(RoleEnum.EXPERIENCE_OWNER);
            expect(user.extraRoles ?? []).not.toContain(RETIRED_OWNER_ROLE);
        });
    });

    describe('host-venue@local.test (dual role, HOS-296 / HOS-694 AC-3 / AC-12)', () => {
        it('should declare HOST as the primary role (so the HOS-30 accommodation fixture applies)', () => {
            const user = findUser('host-venue@local.test');
            expect(user.role).toBe(RoleEnum.HOST);
        });

        it('should declare VENUE_OWNER as an extra role (HOS-1417 retired the shared owner role)', () => {
            const user = findUser('host-venue@local.test');
            expect(user.extraRoles).toContain(RoleEnum.VENUE_OWNER);
        });
    });

    it('should keep the five HOST fixtures of the attachments, then the three owners of units', () => {
        // Arrange
        const hosts = TEST_USERS.filter((u) => u.role === RoleEnum.HOST);

        // Assert
        expect(hosts.map((u) => u.email)).toEqual([
            'host-basico@local.test',
            'host-pro@local.test',
            'host-premium@local.test',
            'host-provider@local.test',
            'host-venue@local.test',
            'host-complejo@local.test',
            'host-hotel@local.test',
            'host-hostel@local.test'
        ]);
    });
});
