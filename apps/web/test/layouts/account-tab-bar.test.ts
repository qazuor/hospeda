/**
 * @file account-tab-bar.test.ts
 * @description HOS-2756 AC-18, AC-20, AC-21, AC-24, AC-31: the account bottom tab
 * bar and its wiring.
 *
 * `.astro` files cannot be rendered under Vitest in this repo, so these read the
 * SOURCE (the documented pattern, see `account-shell.test.ts`). A source test
 * proves a branch is DECLARED, not REACHED: the bar's visible behaviour at 390px
 * is covered by `apps/e2e/tests/account-tab-bar.spec.ts`, and the tab model and
 * active-tab mapping by `test/lib/account-nav-tabs.test.ts`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

const bar = read('components/account/AccountTabBar.astro');
const barCss = read('components/account/AccountTabBar.module.css');
const shell = read('layouts/AccountShell.astro');
const shellCss = read('layouts/AccountShell.module.css');
const layout = read('layouts/AccountLayout.astro');

describe('AccountTabBar.astro', () => {
    it('AC-18: is a labelled <nav> of links with aria-current on the active tab only', () => {
        expect(bar).toContain("<nav class={styles.bar} aria-label={t('account.tabs.navLabel')}");
        expect(bar).toContain(
            "aria-current={tab.id === activeTab ? (activeTabIsRoot ? 'page' : 'location') : undefined}"
        );
        expect(bar).toContain('<a');
        expect(bar).not.toMatch(/<button/);
    });

    it('draws every tab from the model, so the buttons never change by context', () => {
        expect(bar).toContain('tabs.map(');
        expect(bar).toContain('buildUrl({ locale, path: tab.path })');
        expect(bar).not.toMatch(/activeSection|Astro\.locals|permissions/);
    });

    it('gives every tab an icon plus a word, with the icon hidden from assistive tech', () => {
        expect(bar).toContain('<Icon size={26}');
        expect(bar).toContain('aria-hidden="true"');
        expect(bar).toContain('{t(tab.labelKey)}');
    });

    it('hydrates only the pending badge, on the Inicio tab', () => {
        expect(bar.match(/client:/g)).toHaveLength(1);
        expect(bar).toContain("tab.id === 'home' && <AccountTabBarBadge client:idle");
    });

    it('is session-blind', () => {
        expect(bar).not.toContain('Astro.locals');
        expect(bar).not.toContain('Astro.request');
    });
});

describe('AccountTabBar.module.css', () => {
    it('is fixed at the bottom, above the cookie banner inset, plus the safe area, at --z-nav', () => {
        expect(barCss).toContain('position: fixed;');
        expect(barCss).toContain('inset-block-end: var(--bottom-safe-inset, 0px);');
        expect(barCss).toContain('padding-block-end: env(safe-area-inset-bottom, 0px);');
        expect(barCss).toContain('z-index: var(--z-nav);');
    });

    it('is shown below 64rem only', () => {
        const hidden = barCss.match(/@media \(min-width: 64rem\) \{\s*\.bar \{\s*display: none;/);
        expect(hidden).not.toBeNull();
        expect(barCss).not.toMatch(/max-width/);
    });

    it('keeps targets at 48px or more and labels at 13px or more', () => {
        expect(barCss).toContain('--account-tab-bar-height: 4rem;');
        expect(barCss).toMatch(/min-block-size: var\(--account-tab-bar-height\);/);
        expect(barCss).toMatch(/min-inline-size: 3rem;/);
        // `--text-meta` is the 13px token.
        expect(barCss).toContain('font-size: var(--text-meta);');
    });

    it('lets labels wrap instead of truncating them', () => {
        expect(barCss).toContain('overflow-wrap: anywhere;');
        expect(barCss).not.toContain('text-overflow');
        expect(barCss).not.toContain('white-space: nowrap');
    });

    it('marks the active tab by more than color', () => {
        expect(barCss).toContain('.tab[aria-current="page"]::before');
    });
});

describe('AccountShell wiring', () => {
    it('AC-20: renders the bar unless hideTabBar is set, and reserves room under the footer', () => {
        expect(shell).toContain('readonly hideTabBar?: boolean;');
        expect(shell).toContain('const showTabBar = !hideTabBar && tabs.length > 0;');
        expect(shell).toContain(
            '{showTabBar && <AccountTabBar locale={locale} tabs={tabs} activeTab={activeTab} activeTabIsRoot={activeTabIsRoot} />}'
        );
        expect(shell).toContain('data-tab-bar-spacer');
        expect(shellCss).toContain('.tabBarSpacer');
        expect(shellCss).toMatch(
            /\.tabBarSpacer \{\s*block-size: calc\(4rem \+ env\(safe-area-inset-bottom/
        );
    });

    it('stays session-blind: the tabs arrive from the layout', () => {
        expect(shell).not.toContain('Astro.locals');
    });

    it('AC-31: AccountLayout builds the tabs from the nav groups and permissions, never roles', () => {
        expect(layout).toContain(
            'buildAccountTabs({ groups: navModel.groups, permissions: userPermissions, ownsPartner })'
        );
        expect(layout).toContain('resolveActiveTab({ activeSection })');
        const call = layout.slice(layout.indexOf('buildAccountTabs({'));
        expect(call.split('\n')[0]).not.toContain('roles');
    });
});

/** Every `.astro` file under `dir`. */
function astroFiles(dir: string): readonly string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return astroFiles(path);
        return entry.name.endsWith('.astro') ? [path] : [];
    });
}

describe('editor pages hide the bar (StickySaveBar owns the bottom)', () => {
    it('AC-20: the shared editor shell hides it on section pages but not on the hub', () => {
        const editorShell = read('layouts/EditorShellLayout.astro');
        expect(editorShell).toContain('activeSection={accountSection} hideTabBar={!isHub}');
    });

    it('AC-20: every page mounting a save-bar editor island passes hideTabBar to AccountLayout', () => {
        const editors = [
            'PromotionForm',
            'PostEditor',
            'EventEditor',
            'ProfileEditForm',
            'PartnerEditForm'
        ];
        const pages = astroFiles(join(SRC, 'pages/[lang]/mi-cuenta')).filter((file) => {
            const source = readFileSync(file, 'utf8');
            return editors.some((name) => source.includes(`<${name}`));
        });
        // Non-vacuous: the sweep found the editor pages.
        expect(pages.length).toBeGreaterThanOrEqual(6);
        for (const file of pages) {
            const source = readFileSync(file, 'utf8');
            const tags = [...source.matchAll(/<AccountLayout\b[^>]*>/g)].map((match) => match[0]);
            expect(tags.length, file).toBeGreaterThan(0);
            for (const tag of tags) expect(tag, file).toContain('hideTabBar');
        }
    });

    it('no other fixed element joins the editors: the Toast clears the bar and the safe area', () => {
        const toast = read('components/account/ui/Toast.module.css');
        expect(toast).toContain('var(--bottom-safe-inset, 0px)');
        expect(toast).toContain('env(safe-area-inset-bottom, 0px)');
    });
});

describe('hub pages', () => {
    const trips = read('pages/[lang]/mi-cuenta/viajes/index.astro');
    const profile = read('pages/[lang]/mi-cuenta/perfil/index.astro');

    it('AC-18: each passes the activeSection that maps to its own tab', () => {
        expect(trips).toContain('activeSection="viajes"');
        expect(profile).toContain('activeSection="perfil"');
    });

    it('AC-24: Mis viajes builds its rows from the nav model, not a list of its own', () => {
        expect(trips).toContain('buildTripsHubRows({ navModel })');
        expect(trips).not.toMatch(/['"]mi-cuenta\/favoritos/);
    });

    it('AC-23: Mi perfil builds its sections from the nav model and ends with the sign-out island', () => {
        expect(profile).toContain('buildProfileHubSections({');
        expect(profile).toContain('<SignOutRow locale={locale} client:idle />');
        expect(profile.indexOf('sections.map(')).toBeLessThan(profile.indexOf('<SignOutRow'));
    });

    it('both redirect a guest and read nothing but the guard from the session', () => {
        for (const page of [trips, profile]) {
            expect(page).toContain('buildLoginRedirect');
            expect(page.match(/Astro\.locals\.user/g)).toHaveLength(1);
        }
    });
});

describe('Inicio', () => {
    it('AC-22: mounts «Para atender» right under the identity header, above the rest', () => {
        const home = read('pages/[lang]/mi-cuenta/index.astro');
        expect(home).toContain('<PendingItemsBlock locale={locale} client:load />');
        // Owner decision (visual review): avatar, name, email and «Editar perfil» come first.
        expect(home.indexOf('<GeneralDashboardHeader')).toBeLessThan(
            home.indexOf('<PendingItemsBlock')
        );
        expect(home.indexOf('<PendingItemsBlock')).toBeLessThan(
            home.indexOf('<GeneralDashboardStats')
        );
        expect(home).toContain('<GeneralDashboardStats');
        expect(home).toContain('<DashboardLinksSection');
    });
});
