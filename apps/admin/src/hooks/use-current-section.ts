import { useLocation } from '@tanstack/react-router';
import { useMemo } from 'react';
import type { Section } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';
import { resolveActiveNavItem } from '@/lib/nav/resolve-active-nav-item';

/** Returns the single sidebar entry that owns the current location. */
export function useActiveNavItem() {
    const { pathname } = useLocation();
    return useMemo(() => resolveActiveNavItem({ pathname, config: validatedConfig }), [pathname]);
}

/** Resolves the current section, with a fallback for section pages absent from the menu. */
export function useCurrentSection(): Section | undefined {
    const { pathname } = useLocation();
    const active = useActiveNavItem();
    if (active) return validatedConfig.sections[active.sectionId];

    let section: Section | undefined;
    let length = -1;
    for (const candidate of Object.values(validatedConfig.sections)) {
        for (const route of [candidate.defaultRoute, candidate.route]) {
            if (
                route &&
                route.length > length &&
                (pathname === route || pathname.startsWith(`${route}/`))
            ) {
                section = candidate;
                length = route.length;
            }
        }
    }
    return section;
}
