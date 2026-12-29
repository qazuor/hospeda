/**
 * MainMenu Component (T-023)
 *
 * Renders the Level 1 main navigation for the current role's IA template.
 * Sections are shown in the order declared in `roleConfig.mainMenu`.
 *
 * Visibility rule (SPEC-154 §8, AC-17):
 * A section is omitted when the user has ZERO accessible items in its associated
 * sidebar. Accessibility is determined by the user's REAL permissions via
 * `useUserPermissions()` — never by the role. Sections with `sidebar: null`
 * are always shown (no items to filter).
 *
 * ARCHITECTURAL RULE: this component never checks `user.role` for visibility.
 * The role only selects the template (via `useCurrentRoleConfig`). All
 * visibility decisions go through `useUserPermissions()`.
 *
 * @module main-menu/MainMenu
 * @see apps/admin/src/hooks/use-current-role-config.ts — template selector
 * @see apps/admin/src/lib/nav/permission-visibility.ts — shared visibility logic
 * @see SPEC-154 T-023
 */

import type { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import type { Section } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';
import { useCurrentRoleConfig } from '@/hooks/use-current-role-config';
import { useCurrentSection } from '@/hooks/use-current-section';
import { useLocalizedLabel } from '@/hooks/use-localized-label';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { hasSidebarAccessibleItem, resolveSectionLanding } from '@/lib/nav/permission-visibility';
import { resolveNavIcon } from '@/lib/nav-icon-map';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Determines whether a section should appear in the main menu for this user.
 *
 * Rules:
 * - `sidebar: null` → always show (no items to filter).
 * - sidebar does not exist → hide (config inconsistency, safe default).
 * - sidebar has accessible items → show.
 * - sidebar has 0 accessible items → hide.
 *
 * @param section - The IA Section definition.
 * @param userPermissions - The current user's PermissionEnum VALUES.
 * @returns `true` if the section should appear in the main menu.
 */
function isSectionVisibleForUser(
    section: Section,
    userPermissions: readonly PermissionEnum[]
): boolean {
    if (section.sidebar === null) {
        // No sidebar — always show.
        return true;
    }
    const sidebar = validatedConfig.sidebars[section.sidebar];
    if (!sidebar) {
        // Sidebar reference not found — hide as a safe default.
        return false;
    }
    return hasSidebarAccessibleItem({ items: sidebar.items, userPermissions });
}

// ---------------------------------------------------------------------------
// Sub-component: single menu item
// ---------------------------------------------------------------------------

interface MainMenuItemProps {
    readonly section: Section;
    readonly isActive: boolean;
    readonly mobile?: boolean;
    readonly onSelect?: () => void;
}

/**
 * Renders a single main-menu nav link with icon + label, matching
 * HeaderNavItem active styling.
 */
function MainMenuItem({ section, isActive, mobile, onSelect }: MainMenuItemProps) {
    const label = useLocalizedLabel(section.label);
    const IconComponent = section.icon ? resolveNavIcon({ iconName: section.icon }) : undefined;
    const userPermissions = useUserPermissions();
    const href = resolveSectionLanding({
        section,
        items: section.sidebar ? (validatedConfig.sidebars[section.sidebar]?.items ?? []) : [],
        userPermissions
    });

    return (
        <Link
            to={href}
            onClick={onSelect}
            className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 font-medium text-sm transition-colors duration-150',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                isActive
                    ? 'bg-white text-primary shadow-sm'
                    : 'text-foreground/70 hover:bg-white/60 hover:text-primary'
            )}
            aria-current={isActive ? 'page' : undefined}
            data-section-id={section.id}
            data-tour={`main-menu-section-${section.id}`}
        >
            {IconComponent && (
                <span className="flex-shrink-0">
                    <IconComponent
                        size="sm"
                        aria-hidden="true"
                        className={isActive ? undefined : 'icon-river-header'}
                    />
                </span>
            )}
            <span className={mobile ? undefined : 'hidden lg:inline'}>{label}</span>
        </Link>
    );
}

// ---------------------------------------------------------------------------
// Exported component
// ---------------------------------------------------------------------------

/**
 * MainMenu renders the horizontal Level 1 navigation for the current role.
 *
 * - Sections are rendered in the order defined by `roleConfig.mainMenu`.
 * - Sections with 0 accessible items for THIS user are omitted (AC-17).
 * - Visibility is always driven by the user's real permissions, never by role.
 * - Returns `null` if no role config is available (unauthenticated / unknown role).
 *
 * @example
 * ```tsx
 * // Drop-in replacement for the static HeaderNavItem list in Header.tsx
 * <MainMenu />
 * ```
 */
export function MainMenu({ mobile, onSelect }: { mobile?: boolean; onSelect?: () => void } = {}) {
    const roleConfig = useCurrentRoleConfig();
    const activeSection = useCurrentSection();
    const userPermissions = useUserPermissions();

    const visibleSections = useMemo(() => {
        if (!roleConfig?.mainMenu) return [];

        return roleConfig.mainMenu.flatMap((sectionId) => {
            const section = validatedConfig.sections[sectionId];
            if (!section) return [];
            if (!isSectionVisibleForUser(section, userPermissions)) return [];
            return [section];
        });
    }, [roleConfig, userPermissions]);

    if (!roleConfig) {
        return null;
    }

    if (visibleSections.length === 0) {
        return null;
    }

    return (
        <nav
            className={
                mobile
                    ? 'mb-2 grid gap-1 border-b pb-2 md:hidden'
                    : 'hidden items-center gap-1 md:flex'
            }
            aria-label="Main navigation"
            data-tour="main-menu"
        >
            {visibleSections.map((section) => (
                <MainMenuItem
                    key={section.id}
                    section={section}
                    isActive={activeSection?.id === section.id}
                    mobile={mobile}
                    onSelect={onSelect}
                />
            ))}
        </nav>
    );
}
