/**
 * @file compare-verticals.ts
 * @description The per-vertical facts of the listing comparator (HOS-3128).
 *
 * Accommodation, venue ("Comer y salir") and experience each have their own
 * comparison: an independent selection, an independent compare mode, their own
 * `/{locale}/{section}/comparar/` page. A comparison NEVER mixes verticals, so
 * everything that differs between them lives here, in one place, and the store,
 * the guard, the bar and the page read it instead of branching on a string.
 *
 * Framework-free on purpose (no React, no store): the import graph of the
 * client islands reaches it, and so do the SSR pages.
 *
 * @module store/compare-verticals
 */

/** The verticals that can be compared, in display order. */
export const COMPARE_VERTICALS = ['accommodation', 'venue', 'experience'] as const;

/** A vertical that has a comparison. */
export type CompareVertical = (typeof COMPARE_VERTICALS)[number];

/** The facts of one vertical's comparison. */
export interface CompareVerticalConfig {
    /** `/{locale}/{section}/...` path segment of the vertical's listing section. */
    readonly section: 'alojamientos' | 'comer-y-salir' | 'experiencias';
    /** i18n key prefix of the comparison copy (`<prefix>.bar.title`, ...). */
    readonly i18nPrefix: 'accommodations.comparison' | 'venue.comparison' | 'experience.comparison';
    /**
     * localStorage key infix. Empty for accommodation so its persisted selection
     * keeps the keys it has always had (`hospeda:compare:v1`), which means no
     * migration and no lost selection on deploy.
     */
    readonly storageInfix: '' | 'venue:' | 'experience:';
}

/** Per-vertical comparison facts. */
export const COMPARE_VERTICAL_CONFIG: Readonly<Record<CompareVertical, CompareVerticalConfig>> = {
    accommodation: {
        section: 'alojamientos',
        i18nPrefix: 'accommodations.comparison',
        storageInfix: ''
    },
    venue: { section: 'comer-y-salir', i18nPrefix: 'venue.comparison', storageInfix: 'venue:' },
    experience: {
        section: 'experiencias',
        i18nPrefix: 'experience.comparison',
        storageInfix: 'experience:'
    }
};

/** Vertical the legacy, un-parameterised compare exports act on. */
export const DEFAULT_COMPARE_VERTICAL: CompareVertical = 'accommodation';

/**
 * Builds a full i18n key under a vertical's comparison namespace.
 *
 * @param input.vertical - Vertical whose copy is read.
 * @param input.key - Key relative to the comparison namespace (`bar.title`).
 * @returns The absolute key (`venue.comparison.bar.title`).
 */
export function compareKey({
    vertical,
    key
}: {
    readonly vertical: CompareVertical;
    readonly key: string;
}): string {
    return `${COMPARE_VERTICAL_CONFIG[vertical].i18nPrefix}.${key}`;
}

/**
 * Path (relative to `/{locale}/`) of a vertical's comparison page.
 *
 * @param vertical - Vertical to link to.
 * @returns `alojamientos/comparar`, `comer-y-salir/comparar` or `experiencias/comparar`.
 */
export function comparePagePath(vertical: CompareVertical): string {
    return `${COMPARE_VERTICAL_CONFIG[vertical].section}/comparar`;
}
