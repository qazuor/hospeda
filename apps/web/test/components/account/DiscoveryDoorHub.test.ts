/**
 * @file DiscoveryDoorHub.test.ts
 * @description Source-level tests for the shared discovery-door hub component
 * (HOS-131 §6.2/§6.3) — Astro components can't render in Vitest, so this
 * asserts on the source (imports, per-state branches, i18n keys) plus
 * engine-level coverage of the state resolution it wires to
 * `resolveDoorOptionState`.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_DISCOVERY_DOORS } from '../../../src/config/discovery-doors';
import { isVisibleByPermissions, resolveDoorOptionState } from '../../../src/lib/nav-gating';

const source = readFileSync(
    resolve(__dirname, '../../../src/components/account/DiscoveryDoorHub.astro'),
    'utf8'
);

describe('DiscoveryDoorHub.astro — wiring', () => {
    it('resolves per-option state using effective permissions', () => {
        expect(source).toContain(
            "import { isVisibleByPermissions, resolveDoorOptionState } from '@/lib/nav-gating';"
        );
        expect(source).toContain(
            'resolveDoorOptionState({ option, visibility, acquiredOptionIds })'
        );
    });

    it('renders all three per-option states: acquired, comingSoon, unacquired', () => {
        expect(source).toContain("state === 'acquired'");
        expect(source).toContain("state === 'comingSoon'");
        expect(source).toContain("state === 'unacquired'");
    });

    it('shows a "Gestionar" button linking option.manageHref (falling back to the door href) when acquired', () => {
        expect(source).toContain("t('account.doors.common.manageCta')");
        expect(source).toContain('option.manageHref ?? door.href');
    });

    it('resolves the manage href to the absolute adminUrl for a managesInAdminPanel acquired option, and hides the Gestionar button entirely when adminUrl is unset (HOS-134)', () => {
        expect(source).toContain('readonly adminUrl?: string;');
        // manageHref is computed once per acquired option: absolute adminUrl for
        // managesInAdminPanel, else the relative built href.
        expect(source).toContain('option.managesInAdminPanel');
        expect(source).toContain('? adminUrl');
        expect(source).toContain('buildUrl({ locale, path: option.manageHref ?? door.href })');
        // The button only renders when a href resolved — no self-referential
        // link when adminUrl is undefined.
        expect(source).toContain('manageHref && (');
    });

    it('shows a "Próximamente" badge for comingSoon options', () => {
        expect(source).toContain("t('account.doors.common.comingSoonBadge')");
    });

    it('renders the badges as kit StatusPills and the buttons as kit LinkButtons (HOS-2501)', () => {
        expect(source).toContain(
            "import { LinkButton, StatusPill, type StatusTone } from '@/components/account/ui';"
        );
        expect(source).toContain('<StatusPill tone="success">');
        expect(source).toContain('<StatusPill tone="neutral">');
        expect(source).not.toContain('GradientButton');
    });

    it('uses the accent button variant only for the acquire CTA (upsell), secondary otherwise', () => {
        const unacquiredBranch = source.slice(source.indexOf("state === 'unacquired'"));
        expect(unacquiredBranch).toContain('variant="accent"');
        const acquiredBranch = source.slice(
            source.indexOf("state === 'acquired'"),
            source.indexOf("state === 'comingSoon'")
        );
        expect(acquiredBranch).not.toContain('variant="accent"');
    });

    it('carries no color literal, font size or legacy breakpoint in its styles (AC-8)', () => {
        const styles = source.slice(source.indexOf('<style>'));
        expect(styles).not.toMatch(/oklch|#[0-9a-fA-F]{3,8}\b/);
        expect(styles).not.toMatch(/font-size|max-width:|min-width: 768px/);
        expect(styles).toContain('@media (min-width: 48rem)');
    });

    it('reads the comingSoon CTA label from option.ctaI18nKey, not a hardcoded key (avoids drift with the config)', () => {
        const comingSoonBranch = source.slice(
            source.indexOf("state === 'comingSoon'"),
            source.indexOf("state === 'unacquired'")
        );
        expect(comingSoonBranch).toContain('t(option.ctaI18nKey)');
        expect(comingSoonBranch).not.toContain("t('account.doors.common.contactCta')");
    });

    it('shows the acquire CTA (option.ctaI18nKey) for unacquired options', () => {
        expect(source).toContain('t(option.ctaI18nKey)');
    });

    it('renders the door subtitle and every option title/description via i18n, never hardcoded text', () => {
        expect(source).toContain('t(door.subtitleI18nKey)');
        expect(source).toContain('t(option.i18nKey)');
        expect(source).toContain('t(option.descriptionI18nKey)');
    });
});

describe('the aliados intro is printed once', () => {
    const page = readFileSync(
        resolve(__dirname, '../../../src/pages/[lang]/mi-cuenta/aliados/index.astro'),
        'utf8'
    );

    it('keeps it in the page header and turns the hub copy off', () => {
        expect(page).toContain('<PageHeader title={title} description={description}');
        expect(page).toContain('showSubtitle={false}');
        expect(source).toContain('{showSubtitle && <p class="door-hub__subtitle">');
    });
});

describe('DiscoveryDoorHub — per-option state resolution (engine integration)', () => {
    const listing = ACCOUNT_DISCOVERY_DOORS.find((door) => door.id === 'listing');
    const partner = ACCOUNT_DISCOVERY_DOORS.find((door) => door.id === 'partner');

    it('resolves "accommodation" to acquired for a HOST role, unacquired for a plain USER', () => {
        const accommodation = listing?.options.find((option) => option.id === 'accommodation');
        expect(accommodation).toBeDefined();
        if (!accommodation) return;

        expect(
            resolveDoorOptionState({
                option: accommodation,
                visibility: (node) =>
                    isVisibleByPermissions(node, [PermissionEnum.ACCOMMODATION_CREATE])
            })
        ).toBe('acquired');
        expect(
            resolveDoorOptionState({
                option: accommodation,
                visibility: (node) => isVisibleByPermissions(node, [])
            })
        ).toBe('unacquired');
    });

    it('resolves each listing door only for its vertical owner (HOS-134)', () => {
        const venue = listing?.options.find((option) => option.id === 'venue');
        const experience = listing?.options.find((option) => option.id === 'experience');
        expect(venue).toBeDefined();
        expect(experience).toBeDefined();
        if (!venue || !experience) return;
        expect(
            resolveDoorOptionState({
                option: venue,
                visibility: (node) => isVisibleByPermissions(node, [PermissionEnum.VENUE_EDIT_OWN])
            })
        ).toBe('acquired');
        expect(
            resolveDoorOptionState({
                option: experience,
                visibility: (node) => isVisibleByPermissions(node, [PermissionEnum.VENUE_EDIT_OWN])
            })
        ).toBe('unacquired');
        expect(
            resolveDoorOptionState({
                option: experience,
                visibility: (node) =>
                    isVisibleByPermissions(node, [PermissionEnum.EXPERIENCE_EDIT_OWN])
            })
        ).toBe('acquired');
        expect(
            resolveDoorOptionState({
                option: venue,
                visibility: (node) =>
                    isVisibleByPermissions(node, [PermissionEnum.EXPERIENCE_EDIT_OWN])
            })
        ).toBe('unacquired');
    });

    it('resolves the sponsor/partner/serviceProvider lead-only options to unacquired regardless of role (HOS-277 NG-1, no acquiredPermission exists)', () => {
        const leadOnlyOptions =
            partner?.options.filter((option) => !option.id.startsWith('editor')) ?? [];
        for (const option of leadOnlyOptions) {
            expect(
                resolveDoorOptionState({
                    option,
                    visibility: (node) =>
                        isVisibleByPermissions(node, Object.values(PermissionEnum))
                })
            ).toBe('unacquired');
        }
    });

    // HOS-374 OQ-5: one option per content type, each keyed to the permission
    // it actually manages (POST_CREATE / EVENT_CREATE).
    for (const optionId of ['editorPosts', 'editorEvents'] as const) {
        it(`resolves "${optionId}" to acquired for an EDITOR role, unacquired for a plain USER`, () => {
            const editorOption = partner?.options.find((option) => option.id === optionId);
            expect(editorOption).toBeDefined();
            if (!editorOption) return;

            expect(
                resolveDoorOptionState({
                    option: editorOption,
                    visibility: (node) =>
                        isVisibleByPermissions(node, [
                            PermissionEnum.POST_CREATE,
                            PermissionEnum.EVENT_CREATE
                        ])
                })
            ).toBe('acquired');
            expect(
                resolveDoorOptionState({
                    option: editorOption,
                    visibility: (node) => isVisibleByPermissions(node, [])
                })
            ).toBe('unacquired');
        });
    }

    it('resolves both listing-door options to acquired for platform staff (ADMIN)', () => {
        for (const option of listing?.options ?? []) {
            expect(
                resolveDoorOptionState({
                    option,
                    visibility: (node) =>
                        isVisibleByPermissions(node, Object.values(PermissionEnum))
                })
            ).toBe('acquired');
        }
    });
});

describe('DiscoveryDoorHub.astro — acquiredOptionIds prop (HOS-278 §8)', () => {
    it('declares the acquiredOptionIds prop and forwards it to resolveDoorOptionState', () => {
        expect(source).toContain('readonly acquiredOptionIds?: readonly string[];');
        expect(source).toContain(
            'resolveDoorOptionState({ option, visibility, acquiredOptionIds })'
        );
    });
});

describe('DiscoveryDoorHub — acquiredOptionIds override (engine integration)', () => {
    const partner = ACCOUNT_DISCOVERY_DOORS.find((door) => door.id === 'partner');

    it('force-acquires "serviceProvider" when its id is passed, even with no held role', () => {
        const serviceProvider = partner?.options.find((option) => option.id === 'serviceProvider');
        expect(serviceProvider).toBeDefined();
        if (!serviceProvider) return;

        expect(
            resolveDoorOptionState({
                option: serviceProvider,
                visibility: (node) => isVisibleByPermissions(node, []),
                acquiredOptionIds: ['serviceProvider']
            })
        ).toBe('acquired');
    });

    it('leaves "serviceProvider" unacquired when acquiredOptionIds is omitted (pre-HOS-278 behaviour)', () => {
        const serviceProvider = partner?.options.find((option) => option.id === 'serviceProvider');
        expect(serviceProvider).toBeDefined();
        if (!serviceProvider) return;

        expect(
            resolveDoorOptionState({
                option: serviceProvider,
                visibility: (node) => isVisibleByPermissions(node, Object.values(PermissionEnum))
            })
        ).toBe('unacquired');
    });
});

describe('DiscoveryDoorHub — sanity guard against a stray permission enum', () => {
    it('every acquirable option in ACCOUNT_DISCOVERY_DOORS declares a real PermissionEnum member', () => {
        const permissionValues = new Set(Object.values(PermissionEnum));
        for (const door of ACCOUNT_DISCOVERY_DOORS) {
            for (const option of door.options) {
                if (option.acquiredPermission) {
                    expect(permissionValues.has(option.acquiredPermission)).toBe(true);
                }
            }
        }
    });
});
