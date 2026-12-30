/**
 * PageTabs Component
 *
 * Horizontal tab navigation for entity detail pages (Level 3 navigation).
 * Uses URL-based navigation for state persistence.
 */

import type { TranslationKey } from '@repo/i18n';
import { PermissionEnum } from '@repo/schemas';
import { Link, useLocation } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import type { TabConfig } from '@/lib/sections/types';
import { cn } from '@/lib/utils';

export interface PageTabsProps {
    /** Tab configurations */
    tabs: TabConfig[];
    /** Base path for resolving relative tab hrefs */
    basePath?: string;
    /** ID for tabs that carry the entity across routes. */
    entityId?: string;
    /** Additional CSS classes for the container */
    className?: string;
}

/**
 * PageTabs renders a horizontal tab bar for sub-navigation within pages.
 * Each tab is a link that updates the URL.
 */
export function PageTabs({ tabs, basePath, entityId, className }: PageTabsProps) {
    const { t } = useTranslations();
    const location = useLocation();
    const currentPath = location.pathname;

    return (
        <div
            className={cn(
                'scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent mb-6 overflow-x-auto border-b',
                className
            )}
        >
            <div
                role="tablist"
                aria-label={t('admin-nav.tabs.pageSections')}
                className="flex min-w-max gap-4"
            >
                {tabs.map((tab) => {
                    const displayLabel = tab.labelKey
                        ? t(tab.labelKey as TranslationKey)
                        : tab.label;
                    if (tab.search && !entityId) return null;
                    const href = tab.to ?? (basePath ? `${basePath}${tab.href}` : tab.href);
                    const isActive = currentPath === href;

                    return (
                        <PageTab
                            key={tab.id}
                            id={tab.id}
                            label={displayLabel}
                            href={href}
                            search={entityId ? tab.search?.({ entityId }) : undefined}
                            permissions={tab.permissions}
                            icon={tab.icon}
                            isActive={isActive}
                        />
                    );
                })}
            </div>
        </div>
    );
}

interface PageTabProps {
    id: string;
    label: string;
    href: string;
    search?: ReturnType<NonNullable<TabConfig['search']>>;
    permissions?: readonly string[];
    icon?: ReactNode;
    isActive: boolean;
}

function PageTab(props: PageTabProps) {
    return props.permissions?.length ? <PermissionTab {...props} /> : <PageTabLink {...props} />;
}

function PermissionTab(props: PageTabProps) {
    const permissions: readonly string[] = useUserPermissions();
    if (!permissions.includes(PermissionEnum.ACCESS_API_ADMIN)) return null;
    return props.permissions?.every((permission) => permissions.includes(permission)) ? (
        <PageTabLink {...props} />
    ) : null;
}

function PageTabLink({ id, label, href, search, icon, isActive }: PageTabProps) {
    return (
        <Link
            to={href}
            search={search}
            role="tab"
            aria-selected={isActive}
            aria-current={isActive ? 'page' : undefined}
            data-tab-id={id}
            className={cn(
                'relative flex items-center gap-2 whitespace-nowrap px-1 py-3 font-medium text-sm transition-colors duration-150',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                // Active indicator line
                'after:absolute after:right-0 after:bottom-0 after:left-0 after:h-0.5 after:transition-colors',
                isActive ? 'after:bg-primary' : 'after:bg-transparent hover:after:bg-border'
            )}
        >
            {icon && <span className="flex-shrink-0">{icon}</span>}
            <span>{label}</span>
        </Link>
    );
}

/**
 * Pre-defined tab configurations for common entities
 */

export const accommodationTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' },
    { id: 'gallery', label: 'Galería', labelKey: 'admin-tabs.gallery', href: '/gallery' },
    { id: 'amenities', label: 'Amenidades', labelKey: 'admin-tabs.amenities', href: '/amenities' },
    { id: 'reviews', label: 'Reseñas', labelKey: 'admin-tabs.reviews', href: '/reviews' },
    { id: 'pricing', label: 'Precios', labelKey: 'admin-tabs.pricing', href: '/pricing' },
    { id: 'seo', label: 'SEO', labelKey: 'admin-tabs.seo', href: '/seo' },
    {
        id: 'faqs',
        label: 'Preguntas frecuentes',
        labelKey: 'admin-tabs.faqs',
        href: '/faqs'
    },
    {
        id: 'occupancy',
        label: 'Ocupación',
        labelKey: 'admin-tabs.occupancy',
        href: '/occupancy'
    }
];

export const destinationTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' },
    {
        id: 'reviews',
        label: 'Reseñas',
        labelKey: 'admin-tabs.reviews',
        href: '',
        to: '/pendientes/resenas',
        search: ({ entityId }) => ({
            tipo: 'destinos',
            estado: 'todas',
            destinationId: entityId,
            page: 1
        }),
        permissions: [PermissionEnum.DESTINATION_REVIEW_VIEW]
    },
    { id: 'seo', label: 'SEO', labelKey: 'admin-tabs.seo', href: '/seo' },
    {
        id: 'faqs',
        label: 'Preguntas frecuentes',
        labelKey: 'admin-tabs.faqs',
        href: '/faqs'
    }
];

export const userTabs: TabConfig[] = [
    { id: 'profile', label: 'Perfil', labelKey: 'admin-tabs.profile', href: '' },
    {
        id: 'permissions',
        label: 'Permisos',
        labelKey: 'admin-tabs.permissions',
        href: '/permissions'
    }
];

export const eventTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' },
    // HOS-390: photos live in `event_media`, not the entity's JSONB blob, so
    // they get their own tab instead of fields on the edit form.
    { id: 'gallery', label: 'Galería', labelKey: 'admin-tabs.gallery', href: '/gallery' },
    { id: 'seo', label: 'SEO', labelKey: 'admin-tabs.seo', href: '/seo' }
];

export const postTabs: TabConfig[] = [
    { id: 'content', label: 'Contenido', labelKey: 'admin-tabs.content', href: '' },
    // HOS-390: photos live in `post_media`, not the entity's JSONB blob, so
    // they get their own tab instead of fields on the edit form.
    { id: 'gallery', label: 'Galería', labelKey: 'admin-tabs.gallery', href: '/gallery' },
    { id: 'seo', label: 'SEO', labelKey: 'admin-tabs.seo', href: '/seo' },
    {
        id: 'sponsorship',
        label: 'Patrocinio',
        labelKey: 'admin-tabs.sponsorship',
        href: '/sponsorship'
    }
];

export const eventLocationTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' }
];

export const eventOrganizerTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' },
    { id: 'contact', label: 'Contacto', labelKey: 'admin-tabs.contact', href: '/contact' }
];

export const pointOfInterestTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' },
    {
        id: 'categories',
        label: 'Categorías',
        labelKey: 'admin-tabs.categories',
        href: '/categories'
    },
    {
        id: 'destinations',
        label: 'Destinos',
        labelKey: 'admin-tabs.destinations',
        href: '/catalogo/destinos'
    },
    { id: 'edit', label: 'Editar', labelKey: 'admin-tabs.edit', href: '/edit' }
];

export const venueTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' },
    { id: 'gallery', label: 'Galería', labelKey: 'admin-tabs.gallery', href: '/gallery' },
    { id: 'seo', label: 'SEO', labelKey: 'admin-tabs.seo', href: '/seo' },
    {
        id: 'reviews',
        label: 'Reseñas',
        labelKey: 'admin-tabs.reviews',
        href: '/reviews',
        permissions: [PermissionEnum.VENUE_MODERATE_REVIEW]
    }
];

export const experienceTabs: TabConfig[] = [
    { id: 'overview', label: 'General', labelKey: 'admin-tabs.overview', href: '' },
    { id: 'gallery', label: 'Galería', labelKey: 'admin-tabs.gallery', href: '/gallery' },
    { id: 'seo', label: 'SEO', labelKey: 'admin-tabs.seo', href: '/seo' },
    {
        id: 'reviews',
        label: 'Reseñas',
        labelKey: 'admin-tabs.reviews',
        href: '/reviews',
        permissions: [PermissionEnum.EXPERIENCE_MODERATE_REVIEW]
    },
    { id: 'departures', label: 'Salidas', labelKey: 'admin-tabs.departures', href: '/departures' }
];
