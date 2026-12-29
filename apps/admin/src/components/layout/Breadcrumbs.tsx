import type { TranslationKey } from '@repo/i18n';
import { BreadcrumbsIcon } from '@repo/icons';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { validatedConfig } from '@/config/ia/validate';
import { useTranslations } from '@/hooks/use-translations';
import { breadcrumbRoutePatternLabels, breadcrumbSegmentLabels } from '@/lib/breadcrumb-labels';
import { getRoutePaths, isRegisteredPath, matchesRoutePattern } from '@/lib/breadcrumb-routes';
import { ADMIN_HOME_PATH } from '@/lib/nav/admin-home-path';
import { menuLabelIndex } from '@/lib/nav/menu-label-index';
import { adminLogger } from '@/utils/logger';

/**
 * Entity context for breadcrumb customization
 */
export type EntityBreadcrumbContext = {
    /** Entity slug to display instead of ID */
    slug?: string;
    /** Entity name to display */
    name?: string;
    /** Entity type (e.g., 'accommodation', 'destination') */
    type?: string;
};

type LabelResult = { type: 'i18n'; key: string } | { type: 'text'; value: string };

/**
 * The menu's `route → name` index, built once from the validated IA config
 * (HOS-4241). A menu rename changes the breadcrumbs by itself.
 */
const MENU_LABELS = menuLabelIndex({ config: validatedConfig });

/**
 * TanStack marks every link whose path is a prefix of the current location as
 * active and sets `aria-current="page"` on it by itself, after any `activeProps`.
 * Only the last crumb is the current page, so ancestor links match EXACTLY and
 * never count as active while a deeper page is shown (HOS-2664).
 */
const ANCESTOR_LINK_ACTIVE_OPTIONS = { exact: true } as const;

const warnedSegments = new Set<string>();

/**
 * Check if a segment looks like an entity ID (UUID-like or numeric)
 */
export const isEntityId = (segment: string): boolean => {
    // Check for UUID pattern (8-4-4-4-12 characters)
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    // Check for numeric ID
    const numericPattern = /^\d+$/;
    // Check for MongoDB ObjectId pattern (24 hex characters)
    const objectIdPattern = /^[0-9a-f]{24}$/i;

    return (
        uuidPattern.test(segment) || numericPattern.test(segment) || objectIdPattern.test(segment)
    );
};

/**
 * Resolves the label of one crumb. Order (HOS-4241):
 *
 * 1. the entity's own name (entity context on an id-like last segment);
 * 2. the menu index (`route → name`: a link wins for its own route, deeper
 *    structural prefixes read as the group they live under);
 * 3. the first segment of a structural prefix reads as the section of the
 *    screen being shown, so `/platform/ops/logs` reads «Plataforma» and never
 *    the first section that registered under `/platform`;
 * 4. the detail-route patterns (e.g. a subscription id → «Suscripción»);
 * 5. a generic detail label for any other id-like last segment;
 * 6. the trailing-segment dictionary (suffixes like `edit`, `gallery`).
 *
 * Nothing that reaches the end is shown raw to the user in production: the
 * capitalized segment survives only as the visible last resort, and the
 * `Breadcrumbs.real-router` test fails if any real route falls through to it.
 */
export const getLabelForPath = (
    path: string,
    entityContext?: EntityBreadcrumbContext,
    currentPath?: string
): LabelResult => {
    // Check if this is an entity detail path (contains an ID-like segment)
    const segments = path.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1];

    // If we have entity context and this looks like an entity ID path
    if (entityContext && lastSegment && isEntityId(lastSegment)) {
        // Use entity name if available, otherwise use slug
        const name = entityContext.name?.trim() || entityContext.slug?.trim();
        if (name) return { type: 'text', value: name };
    }

    // The menu's name for the route (or for the section prefix it lives under).
    const menuLabel = MENU_LABELS.get(path);
    if (menuLabel !== undefined) return { type: 'text', value: menuLabel };

    // A shared first segment follows the section of the current screen (H2 of
    // the F6.13 review): the index leaves first segments open on purpose.
    if (
        currentPath !== undefined &&
        path !== currentPath &&
        currentPath.startsWith(`${path}/`) &&
        segments.length === 1
    ) {
        const sectionLabel = MENU_LABELS.sectionLabelFor(currentPath);
        if (sectionLabel !== undefined) return { type: 'text', value: sectionLabel };
    }

    // Detail-route patterns whose last segment is a dynamic id (e.g.
    // `/billing/subscriptions/<uuid>` shows «Suscripción», not the uuid).
    for (const [pattern, key] of Object.entries(breadcrumbRoutePatternLabels)) {
        if (matchesRoutePattern({ path, pattern })) {
            return { type: 'i18n', key };
        }
    }

    if (lastSegment && isEntityId(lastSegment)) {
        return { type: 'i18n', key: 'ui.navigation.detail' };
    }

    // Trailing-segment dictionary (e.g. nested routes like
    // `/accommodations/<id>/amenities` where only the suffix is translatable).
    const seg = lastSegment ?? '';
    if (breadcrumbSegmentLabels[seg]) {
        return { type: 'i18n', key: breadcrumbSegmentLabels[seg] };
    }

    if (import.meta.env.DEV && !warnedSegments.has(seg)) {
        warnedSegments.add(seg);
        adminLogger.warn('Missing breadcrumb label for segment', { segment: seg });
    }

    // Preserve the existing fallback while making missing labels visible in development.
    return { type: 'text', value: seg.charAt(0).toUpperCase() + seg.slice(1) };
};

type BreadcrumbsProps = {
    /** Entity context for customizing breadcrumb labels */
    entityContext?: EntityBreadcrumbContext;
};

/** Render the route hierarchy with a non-linked current page. */
export const Breadcrumbs = ({ entityContext }: BreadcrumbsProps = {}) => {
    const { t } = useTranslations();
    const { location } = useRouterState();
    const router = useRouter();
    const routePaths = getRoutePaths({ router });
    // Use pathname instead of href to exclude query parameters
    const segments = location.pathname.split('/').filter(Boolean);
    const paths: string[] = [];
    segments.forEach((_, idx) => {
        paths.push(`/${segments.slice(0, idx + 1).join('/')}`);
    });

    return (
        <nav
            aria-label={t('ui.accessibility.breadcrumb')}
            className="min-w-0 truncate text-muted-foreground text-sm"
        >
            <ol className="flex min-w-0 flex-nowrap items-center truncate">
                <li className="min-w-0 truncate">
                    {paths.length === 0 ? (
                        <span
                            aria-current="page"
                            className="block max-w-[24ch] truncate"
                            title={t('ui.navigation.home')}
                        >
                            {t('ui.navigation.home')}
                        </span>
                    ) : (
                        <Link
                            to={ADMIN_HOME_PATH}
                            activeOptions={ANCESTOR_LINK_ACTIVE_OPTIONS}
                            className="block max-w-[24ch] truncate hover:underline"
                            title={t('ui.navigation.home')}
                        >
                            {t('ui.navigation.home')}
                        </Link>
                    )}
                </li>
                {paths.map((p, index) => {
                    const label = getLabelForPath(p, entityContext, location.pathname);
                    const displayText =
                        label.type === 'i18n' ? t(label.key as TranslationKey) : label.value;
                    const registered = isRegisteredPath({ path: p, routePaths });
                    const isLast = index === paths.length - 1;
                    return (
                        <li
                            key={p}
                            className="flex min-w-0 items-center truncate"
                        >
                            <BreadcrumbsIcon
                                aria-hidden="true"
                                className="mx-2 h-4 w-4 shrink-0"
                            />
                            {registered && !isLast ? (
                                <Link
                                    to={p}
                                    activeOptions={ANCESTOR_LINK_ACTIVE_OPTIONS}
                                    className="max-w-[24ch] truncate hover:underline"
                                    title={displayText}
                                >
                                    {displayText}
                                </Link>
                            ) : (
                                <span
                                    aria-current={isLast ? 'page' : undefined}
                                    className="max-w-[24ch] truncate text-muted-foreground"
                                    title={displayText}
                                >
                                    {displayText}
                                </span>
                            )}
                        </li>
                    );
                })}
            </ol>
        </nav>
    );
};
