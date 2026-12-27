/**
 * Document title of the panel, derived from the navigation config.
 */

import { type AdminIAConfig, resolveLabel } from '@/config/ia/schema';

/** Title of a page that belongs to no section. */
export const BASE_TITLE = 'Hospeda Admin';

/** Input of {@link getDocumentTitle}. */
export interface GetDocumentTitleInput {
    /** Current pathname. */
    readonly pathname: string;
    /** Sections of the validated IA config. */
    readonly sections: AdminIAConfig['sections'];
}

/**
 * Derives the document title of a pathname.
 *
 * Finds the section whose `defaultRoute` or `route` is the longest prefix of the
 * pathname and returns `sectionLabel · Hospeda Admin`. Falls back to
 * {@link BASE_TITLE} when no section matches.
 */
export const getDocumentTitle = ({ pathname, sections }: GetDocumentTitleInput): string => {
    let bestLabel: string | undefined;
    let bestScore = -1;

    for (const section of Object.values(sections)) {
        for (const candidate of [section.defaultRoute ?? section.route, section.route]) {
            if (!candidate) continue;
            if (pathname === candidate || pathname.startsWith(`${candidate}/`)) {
                const score = candidate.length;
                if (score > bestScore) {
                    bestScore = score;
                    bestLabel = resolveLabel({ label: section.label });
                }
            }
        }
    }

    return bestLabel ? `${bestLabel} · ${BASE_TITLE}` : BASE_TITLE;
};
