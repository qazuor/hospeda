/**
 * Unit tests for the role-permissions seed static data.
 *
 * These tests verify the ROLE_PERMISSIONS constant directly — no database
 * connection is required because the data is a pure in-memory declaration.
 *
 * Literal string values are used instead of @repo/schemas imports to avoid
 * workspace module resolution issues in the Vitest runner (same approach as
 * systemUser.seed.test.ts). Values MUST match packages/schemas/src/enums/
 * permission.enum.ts and role.enum.ts.
 *
 * Focus:
 *   SPEC-155 T-016: EDITOR role newsletter permission grants.
 *   SPEC-164 T-003: ADMIN billing surface revocation (19 perms → SUPER_ADMIN-only).
 */

import { describe, expect, it } from 'vitest';
import { _internals } from '../../src/required/rolePermissions.seed.js';

/** The retired owner role, spelled in parts so the old word stays out of the tree. */
const RETIRED_OWNER_ROLE = `${'COMM' + 'ERCE'}_OWNER`;

// Use literal values to avoid workspace resolution issues.
// Must match packages/schemas/src/enums/role.enum.ts and permission.enum.ts.
const EDITOR = 'EDITOR' as const;
const NEWSLETTER_CAMPAIGN_VIEW = 'newsletter.campaign.view' as const;
const NEWSLETTER_CAMPAIGN_WRITE = 'newsletter.campaign.write' as const;
const NEWSLETTER_CAMPAIGN_SEND = 'newsletter.campaign.send' as const;
const NEWSLETTER_SUBSCRIBER_VIEW = 'newsletter.subscriber.view' as const;

const { ROLE_PERMISSIONS } = _internals;

it('grants all and only the staff schedule permissions in the baseline (HOS-2637)', () => {
    const grants = Object.entries(ROLE_PERMISSIONS).flatMap(([role, permissions]) =>
        permissions
            .filter((permission) => permission.startsWith('newsletter.schedule.'))
            .map((permission) => [role, permission].join(':'))
    );

    expect(grants.sort()).toEqual(
        ['ADMIN', 'SUPER_ADMIN'].flatMap((role) =>
            ['manage', 'view', 'write'].map((action) => `${role}:newsletter.schedule.${action}`)
        )
    );
});

it('grants billing.manageAgreements to SUPER_ADMIN only in the baseline (HOS-2211 AC-10.5)', () => {
    const holders = Object.entries(ROLE_PERMISSIONS)
        .filter(([, permissions]) =>
            (permissions as readonly string[]).includes('billing.manageAgreements')
        )
        .map(([role]) => role);

    expect(holders).toEqual(['SUPER_ADMIN']);
});

it('grants commercialProposal.manage to SUPER_ADMIN only in the baseline (HOS-3250 AC-5.4)', () => {
    const holders = Object.entries(ROLE_PERMISSIONS)
        .filter(([, permissions]) =>
            (permissions as readonly string[]).includes('commercialProposal.manage')
        )
        .map(([role]) => role);

    expect(holders).toEqual(['SUPER_ADMIN']);
});

describe('ROLE_PERMISSIONS — EDITOR newsletter permissions (SPEC-155 T-016)', () => {
    // Cast through unknown to satisfy the Record index signature without
    // importing the enums from @repo/schemas.
    const editorPerms = ROLE_PERMISSIONS[EDITOR as unknown as keyof typeof ROLE_PERMISSIONS];

    it('grants NEWSLETTER_CAMPAIGN_VIEW to EDITOR', () => {
        expect(editorPerms).toContain(NEWSLETTER_CAMPAIGN_VIEW);
    });

    it('grants NEWSLETTER_CAMPAIGN_WRITE to EDITOR', () => {
        expect(editorPerms).toContain(NEWSLETTER_CAMPAIGN_WRITE);
    });

    it('grants NEWSLETTER_SUBSCRIBER_VIEW to EDITOR', () => {
        expect(editorPerms).toContain(NEWSLETTER_SUBSCRIBER_VIEW);
    });

    it('does NOT grant NEWSLETTER_CAMPAIGN_SEND to EDITOR (send stays admin-only)', () => {
        expect(editorPerms).not.toContain(NEWSLETTER_CAMPAIGN_SEND);
    });
});

describe('ROLE_PERMISSIONS — direct email permissions (HOS-2685)', () => {
    const DIRECT_EMAIL_PERMISSIONS = [
        'directEmail.view',
        'directEmail.send',
        'directEmail.template.write'
    ] as const;
    const permsOf = (role: string) =>
        ROLE_PERMISSIONS[role as unknown as keyof typeof ROLE_PERMISSIONS] as readonly string[];

    it.each(['SUPER_ADMIN', 'ADMIN'])('grants all three to %s', (role) => {
        for (const permission of DIRECT_EMAIL_PERMISSIONS) {
            expect(permsOf(role)).toContain(permission);
        }
    });

    it('does NOT grant any of them to EDITOR', () => {
        for (const permission of DIRECT_EMAIL_PERMISSIONS) {
            expect(permsOf(EDITOR)).not.toContain(permission);
        }
    });
});

// ---------------------------------------------------------------------------
// SPEC-164 T-003 — Billing surface is SUPER_ADMIN-only
// ---------------------------------------------------------------------------
// Literal permission values from packages/schemas/src/enums/permission.enum.ts.
// Role literal values from packages/schemas/src/enums/role.enum.ts.

const ADMIN = 'ADMIN' as const;
const SUPER_ADMIN = 'SUPER_ADMIN' as const;

/**
 * The permissions revoked from ADMIN by SPEC-164 that still exist. SPEC-164
 * revoked 19; the six old billing ones among them were retired from the enum
 * entirely by HOS-1419, leaving 13.
 */
const SPEC_164_REVOKED_PERMS = [
    // Sponsorship _ANY (6)
    'sponsorship.view.any',
    'sponsorship.update.any',
    'sponsorship.softDelete.any',
    'sponsorship.hardDelete.any',
    'sponsorship.restore.any',
    'sponsorship.updateVisibility.any',
    // Owner-promotion _ANY (6)
    'ownerPromotion.view.any',
    'ownerPromotion.update.any',
    'ownerPromotion.softDelete.any',
    'ownerPromotion.hardDelete.any',
    'ownerPromotion.restore.any',
    'ownerPromotion.updateVisibility.any',
    // Post-sponsorship (1)
    'post.sponsorship.manage'
] as const;

describe('ROLE_PERMISSIONS — SPEC-164 admin billing surface (SUPER_ADMIN-only)', () => {
    type RoleKey = keyof typeof ROLE_PERMISSIONS;
    const adminPerms = ROLE_PERMISSIONS[ADMIN as unknown as RoleKey] as readonly string[];
    const superAdminPerms = ROLE_PERMISSIONS[
        SUPER_ADMIN as unknown as RoleKey
    ] as readonly string[];

    // AC-15: ADMIN does NOT hold any of the 13 surviving revoked permissions.
    describe('AC-15: ADMIN does not hold any of the 13 surviving revoked permissions', () => {
        it('has exactly 13 permissions in the revoked list', () => {
            // Arrange / Act
            const count = SPEC_164_REVOKED_PERMS.length;
            // Assert
            expect(count).toBe(13);
        });

        for (const perm of SPEC_164_REVOKED_PERMS) {
            it(`does NOT grant "${perm}" to ADMIN`, () => {
                expect(adminPerms).not.toContain(perm);
            });
        }
    });

    // AC-16: ADMIN still holds POST_SPONSOR_MANAGE and ACCESS_PANEL_ADMIN.
    describe('AC-16: ADMIN still holds non-revoked permissions', () => {
        it('grants "post.sponsor.manage" to ADMIN (distinct from post.sponsorship.manage)', () => {
            expect(adminPerms).toContain('post.sponsor.manage');
        });

        it('grants "access.panelAdmin" to ADMIN', () => {
            expect(adminPerms).toContain('access.panelAdmin');
        });
    });

    // AC-17: SUPER_ADMIN seed list still contains all 13 surviving permissions.
    describe('AC-17: SUPER_ADMIN seed list retains all 13 surviving permissions', () => {
        for (const perm of SPEC_164_REVOKED_PERMS) {
            it(`grants "${perm}" to SUPER_ADMIN`, () => {
                expect(superAdminPerms).toContain(perm);
            });
        }
    });
});

// ---------------------------------------------------------------------------
// SPEC-170 T-011 — Per-user permission-management trio seeded to SUPER_ADMIN
// ---------------------------------------------------------------------------
// Literal permission values from packages/schemas/src/enums/permission.enum.ts.
// Seeding these explicitly stops the panel gate from relying on the
// all-permissions short-circuit; they remain SUPER_ADMIN-only.

const PERMISSION_MANAGEMENT_TRIO = [
    'permission.view',
    'permission.assign',
    'permission.revoke'
] as const;

describe('ROLE_PERMISSIONS — SPEC-170 permission-management gate (SUPER_ADMIN-only)', () => {
    type RoleKey = keyof typeof ROLE_PERMISSIONS;
    const superAdminPerms = ROLE_PERMISSIONS[
        SUPER_ADMIN as unknown as RoleKey
    ] as readonly string[];
    const adminPerms = ROLE_PERMISSIONS[ADMIN as unknown as RoleKey] as readonly string[];

    for (const perm of PERMISSION_MANAGEMENT_TRIO) {
        it(`grants "${perm}" to SUPER_ADMIN`, () => {
            expect(superAdminPerms).toContain(perm);
        });

        it(`does NOT grant "${perm}" to ADMIN`, () => {
            expect(adminPerms).not.toContain(perm);
        });
    }
});

// ---------------------------------------------------------------------------
// SPEC-271 — Partner admin permissions seeded to staff roles
// ---------------------------------------------------------------------------

describe('ROLE_PERMISSIONS — SPEC-271 partner admin grants', () => {
    type RoleKey = keyof typeof ROLE_PERMISSIONS;
    const superAdminPerms = ROLE_PERMISSIONS[
        SUPER_ADMIN as unknown as RoleKey
    ] as readonly string[];
    const adminPerms = ROLE_PERMISSIONS[ADMIN as unknown as RoleKey] as readonly string[];

    for (const perm of ['partner.viewAll', 'partner.manage'] as const) {
        it(`grants "${perm}" to SUPER_ADMIN`, () => {
            expect(superAdminPerms).toContain(perm);
        });

        it(`grants "${perm}" to ADMIN`, () => {
            expect(adminPerms).toContain(perm);
        });
    }
});

// ---------------------------------------------------------------------------
// SPEC-156 — Platform Settings V1 role bundle assignments (D1, AC-22..AC-27)
// ---------------------------------------------------------------------------
// Literal permission values from packages/schemas/src/enums/permission.enum.ts
// (SPEC-156 block). Role literals from role.enum.ts.

const HOST = 'HOST' as const;
const CLIENT_MANAGER = 'CLIENT_MANAGER' as const;
const SPONSOR = 'SPONSOR' as const;
const USER = 'USER' as const;
const GUEST = 'GUEST' as const;
const SYSTEM = 'SYSTEM' as const;

const SETTINGS_GENERAL_VIEW = 'settings.general.view' as const;
const SETTINGS_GENERAL_WRITE = 'settings.general.write' as const;
const MAINTENANCE_MODE_WRITE = 'system.maintenanceMode.write' as const;
const BILLING_SETTINGS_VIEW = 'billing.settings.view' as const;
const BILLING_SETTINGS_WRITE = 'billing.settings.write' as const;
const USER_UPDATE_SELF = 'user.update.self' as const;
/** Old billing values retired by HOS-1419; no role may hold them. */
const RETIRED_BILLING_PERMS = [
    'billing.view.own',
    'subscription.view.own',
    'billing.addon.purchase',
    'billing.readAll',
    'billing.manage',
    'subscription.manage'
] as const;

const ALL_SPEC_156_PERMS = [
    SETTINGS_GENERAL_VIEW,
    SETTINGS_GENERAL_WRITE,
    MAINTENANCE_MODE_WRITE,
    BILLING_SETTINGS_VIEW,
    BILLING_SETTINGS_WRITE,
    USER_UPDATE_SELF
] as const;

describe('ROLE_PERMISSIONS — SPEC-156 Platform Settings V1 (D1)', () => {
    type RoleKey = keyof typeof ROLE_PERMISSIONS;
    const get = (role: string): readonly string[] =>
        (ROLE_PERMISSIONS[role as unknown as RoleKey] ?? []) as readonly string[];

    const superAdmin = get(SUPER_ADMIN);
    const admin = get(ADMIN);
    const host = get(HOST);
    const editor = get(EDITOR);
    const clientManager = get(CLIENT_MANAGER);
    const sponsor = get(SPONSOR);
    const user = get(USER);
    const guest = get(GUEST);
    const system = get(SYSTEM);

    describe('SUPER_ADMIN holds the full set (all 6 surviving perms)', () => {
        for (const perm of ALL_SPEC_156_PERMS) {
            it(`grants "${perm}" to SUPER_ADMIN`, () => {
                expect(superAdmin).toContain(perm);
            });
        }
    });

    describe('ADMIN holds 5 (no MAINTENANCE_MODE_WRITE — SUPER_ADMIN-only)', () => {
        const adminExpected = [
            SETTINGS_GENERAL_VIEW,
            SETTINGS_GENERAL_WRITE,
            BILLING_SETTINGS_VIEW,
            BILLING_SETTINGS_WRITE,
            USER_UPDATE_SELF
        ] as const;

        for (const perm of adminExpected) {
            it(`grants "${perm}" to ADMIN`, () => {
                expect(admin).toContain(perm);
            });
        }

        it('does NOT grant MAINTENANCE_MODE_WRITE to ADMIN', () => {
            expect(admin).not.toContain(MAINTENANCE_MODE_WRITE);
        });
    });

    describe('HOST has Mi cuenta self-edit but no admin-tier settings', () => {
        it('grants USER_UPDATE_SELF to HOST', () => {
            expect(host).toContain(USER_UPDATE_SELF);
        });

        it('does NOT grant MAINTENANCE_MODE_WRITE to HOST', () => {
            expect(host).not.toContain(MAINTENANCE_MODE_WRITE);
        });

        it('does NOT grant SETTINGS_GENERAL_WRITE to HOST (admin-only)', () => {
            expect(host).not.toContain(SETTINGS_GENERAL_WRITE);
        });
    });

    describe('USER_UPDATE_SELF granted to all authenticated roles', () => {
        const authenticatedRoles: Array<readonly [string, readonly string[]]> = [
            ['SUPER_ADMIN', superAdmin],
            ['ADMIN', admin],
            ['HOST', host],
            ['EDITOR', editor],
            ['CLIENT_MANAGER', clientManager],
            ['USER', user],
            ['SPONSOR', sponsor]
        ];

        for (const [roleName, perms] of authenticatedRoles) {
            it(`grants USER_UPDATE_SELF to ${roleName}`, () => {
                expect(perms).toContain(USER_UPDATE_SELF);
            });
        }
    });

    describe('GUEST and SYSTEM hold none of the new SPEC-156 perms', () => {
        for (const perm of ALL_SPEC_156_PERMS) {
            it(`does NOT grant "${perm}" to GUEST`, () => {
                expect(guest).not.toContain(perm);
            });
            it(`does NOT grant "${perm}" to SYSTEM`, () => {
                expect(system).not.toContain(perm);
            });
        }
    });

    describe('No role holds a retired old-billing permission (HOS-1419)', () => {
        const allRoles: Array<readonly [string, readonly string[]]> = [
            ['SUPER_ADMIN', superAdmin],
            ['ADMIN', admin],
            ['HOST', host],
            ['EDITOR', editor],
            ['CLIENT_MANAGER', clientManager],
            ['USER', user],
            ['SPONSOR', sponsor],
            ['GUEST', guest],
            ['SYSTEM', system]
        ];

        for (const [roleName, perms] of allRoles) {
            for (const perm of RETIRED_BILLING_PERMS) {
                it(`does NOT grant "${perm}" to ${roleName}`, () => {
                    expect(perms).not.toContain(perm);
                });
            }
        }
    });

    describe('Settings/maintenance gates remain admin-only', () => {
        const nonAdminRoles: Array<readonly [string, readonly string[]]> = [
            ['EDITOR', editor],
            ['CLIENT_MANAGER', clientManager],
            ['USER', user],
            ['SPONSOR', sponsor],
            ['HOST', host]
        ];

        const adminOnlyGates = [
            SETTINGS_GENERAL_VIEW,
            SETTINGS_GENERAL_WRITE,
            MAINTENANCE_MODE_WRITE,
            BILLING_SETTINGS_VIEW,
            BILLING_SETTINGS_WRITE
        ] as const;

        for (const [roleName, perms] of nonAdminRoles) {
            for (const perm of adminOnlyGates) {
                it(`does NOT grant "${perm}" to ${roleName}`, () => {
                    expect(perms).not.toContain(perm);
                });
            }
        }
    });
});

// ---------------------------------------------------------------------------
// SPEC-173 T-023 — AI_SETTINGS_MANAGE is SUPER_ADMIN-only
// ---------------------------------------------------------------------------

describe('ROLE_PERMISSIONS — AI_SETTINGS_MANAGE is SUPER_ADMIN-only (SPEC-173 T-023)', () => {
    type RoleKey = keyof typeof ROLE_PERMISSIONS;
    const AI_SETTINGS_MANAGE = 'ai.settings.manage' as const;
    const superAdminPerms = ROLE_PERMISSIONS[
        SUPER_ADMIN as unknown as RoleKey
    ] as readonly string[];

    const nonSuperRoles: Array<readonly [string, readonly string[]]> = [
        ['ADMIN', ROLE_PERMISSIONS[ADMIN as unknown as RoleKey] as readonly string[]],
        ['EDITOR', ROLE_PERMISSIONS[EDITOR as unknown as RoleKey] as readonly string[]],
        ['HOST', ROLE_PERMISSIONS['HOST' as unknown as RoleKey] as readonly string[]],
        ['USER', ROLE_PERMISSIONS['USER' as unknown as RoleKey] as readonly string[]]
    ];

    it('grants AI_SETTINGS_MANAGE to SUPER_ADMIN', () => {
        expect(superAdminPerms).toContain(AI_SETTINGS_MANAGE);
    });

    for (const [roleName, perms] of nonSuperRoles) {
        it(`does NOT grant AI_SETTINGS_MANAGE to ${roleName}`, () => {
            expect(perms).not.toContain(AI_SETTINGS_MANAGE);
        });
    }
});

// ---------------------------------------------------------------------------
// HOS-1417: retired grants of the old shared owner family must be absent from every baseline role.
const RETIRED_PERMISSION_SUFFIXES = [
    'editOwn',
    'create',
    'viewAll',
    'editAll',
    'delete',
    'moderateReview',
    'moderationChange'
] as const;
/** The retired permission family prefix, spelled in parts so the old word stays out of the tree. */
const RETIRED_PERMISSION_PREFIX = 'comm' + 'erce';
const RETIRED_LISTING_PERMS = RETIRED_PERMISSION_SUFFIXES.map(
    (suffix) => `${RETIRED_PERMISSION_PREFIX}.${suffix}`
);

describe('ROLE_PERMISSIONS — retired owner-family grants', () => {
    it('has no retired shared owner role', () => {
        expect(Object.keys(ROLE_PERMISSIONS)).not.toContain(RETIRED_OWNER_ROLE);
    });

    it('grants none of the seven retired permissions', () => {
        for (const perms of Object.values(ROLE_PERMISSIONS)) {
            for (const permission of RETIRED_LISTING_PERMS) {
                expect(perms).not.toContain(permission);
            }
        }
    });
});

// ---------------------------------------------------------------------------
// HOS-152 — HOST/<retired owner role> must NOT hold ACCESS_PANEL_ADMIN
// HOS-374 D-1 — EDITOR/CLIENT_MANAGER must NOT hold ACCESS_PANEL_ADMIN either
// ---------------------------------------------------------------------------
// Regression test: HOST and the retired owner role were incorrectly granted
// ACCESS_PANEL_ADMIN, which (combined with a web-side redirect bug) let
// non-staff owners land in and navigate the admin panel after publishing
// their first accommodation. Neither role should ever reach the admin panel —
// they self-manage entirely in the web app (/mi-cuenta). Only the staff
// roles below may hold this permission.
//
// HOS-374 D-1 narrowed the staff allow-list further: EDITOR now authors from
// `/mi-cuenta` (§5.2) and CLIENT_MANAGER's panel access was never activated
// (NG-3) — both are removed from ACCESS_PANEL_ADMIN, leaving SUPER_ADMIN and
// ADMIN as the only roles that reach the admin panel.

const ACCESS_PANEL_ADMIN = 'access.panelAdmin' as const;
const ACCESS_API_ADMIN = 'access.apiAdmin' as const;
const STAFF_ROLES_WITH_ADMIN_PANEL_ACCESS = ['SUPER_ADMIN', 'ADMIN'] as const;

/** All RoleEnum values, kept as literals to avoid importing @repo/schemas enums. */
const ALL_ROLES = [
    'SUPER_ADMIN',
    'ADMIN',
    'CLIENT_MANAGER',
    'EDITOR',
    'HOST',
    'VENUE_OWNER',
    'EXPERIENCE_OWNER',
    'PARTNER_OWNER',
    'SPONSOR',
    'USER',
    'GUEST',
    'SYSTEM'
] as const;

describe('ROLE_PERMISSIONS — ACCESS_PANEL_ADMIN restricted to staff roles (HOS-152, HOS-374 D-1)', () => {
    type RoleKey = keyof typeof ROLE_PERMISSIONS;
    const get = (role: string): readonly string[] =>
        (ROLE_PERMISSIONS[role as unknown as RoleKey] ?? []) as readonly string[];

    it('does NOT grant ACCESS_PANEL_ADMIN to HOST', () => {
        expect(get('HOST')).not.toContain(ACCESS_PANEL_ADMIN);
    });

    describe('audit: only staff roles may hold ACCESS_PANEL_ADMIN', () => {
        for (const role of ALL_ROLES) {
            const isStaff = (STAFF_ROLES_WITH_ADMIN_PANEL_ACCESS as readonly string[]).includes(
                role
            );

            if (isStaff) {
                it(`grants ACCESS_PANEL_ADMIN to ${role} (staff)`, () => {
                    expect(get(role)).toContain(ACCESS_PANEL_ADMIN);
                });
            } else {
                it(`does NOT grant ACCESS_PANEL_ADMIN to ${role} (non-staff)`, () => {
                    expect(get(role)).not.toContain(ACCESS_PANEL_ADMIN);
                });
            }
        }
    });

    // HOS-374 §2.5 / D-1: the API admin tier accepts EITHER ACCESS_PANEL_ADMIN OR
    // ACCESS_API_ADMIN (apps/api/src/middlewares/authorization.ts). A guard that
    // only covered the panel permission would leave the admin API reachable by a
    // role that lost the panel but kept this one — so it gets the same audit.
    describe('audit: only staff roles may hold ACCESS_API_ADMIN', () => {
        for (const role of ALL_ROLES) {
            const isStaff = (STAFF_ROLES_WITH_ADMIN_PANEL_ACCESS as readonly string[]).includes(
                role
            );

            if (isStaff) {
                it(`grants ACCESS_API_ADMIN to ${role} (staff)`, () => {
                    expect(get(role)).toContain(ACCESS_API_ADMIN);
                });
            } else {
                it(`does NOT grant ACCESS_API_ADMIN to ${role} (non-staff)`, () => {
                    expect(get(role)).not.toContain(ACCESS_API_ADMIN);
                });
            }
        }
    });
});

// ---------------------------------------------------------------------------
// HOS-2766 D-7 — USER_BLOCK (the admin ban routes) is SUPER_ADMIN + ADMIN only
// ---------------------------------------------------------------------------

describe('ROLE_PERMISSIONS — USER_BLOCK leaves CLIENT_MANAGER (HOS-2766 D-7)', () => {
    type RoleKey = keyof typeof ROLE_PERMISSIONS;
    const USER_BLOCK = 'user.block' as const;
    const permsOf = (role: string) =>
        ROLE_PERMISSIONS[role as unknown as RoleKey] as readonly string[];

    it('does NOT grant USER_BLOCK to CLIENT_MANAGER', () => {
        expect(permsOf('CLIENT_MANAGER')).not.toContain(USER_BLOCK);
    });

    it.each(['SUPER_ADMIN', 'ADMIN'])('keeps USER_BLOCK on %s', (role) => {
        expect(permsOf(role)).toContain(USER_BLOCK);
    });
});

// ---------------------------------------------------------------------------
// HOS-2766 D-10 — USER_BLOCK_PRIVILEGED (ban a user who can ban) is SUPER_ADMIN only
// ---------------------------------------------------------------------------

describe('ROLE_PERMISSIONS — USER_BLOCK_PRIVILEGED is SUPER_ADMIN-only (HOS-2766 D-10)', () => {
    const USER_BLOCK_PRIVILEGED = 'user.block.privileged' as const;

    it('grants USER_BLOCK_PRIVILEGED to SUPER_ADMIN and to no other role', () => {
        // Arrange / Act
        const holders = Object.entries(ROLE_PERMISSIONS)
            .filter(([, permissions]) =>
                (permissions as readonly string[]).includes(USER_BLOCK_PRIVILEGED)
            )
            .map(([role]) => role);

        // Assert
        expect(holders).toEqual(['SUPER_ADMIN']);
    });
});
