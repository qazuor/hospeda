import type { ReactNode } from 'react';
import { Breadcrumbs } from '@/components/layout/Breadcrumbs';
import { destinationTabs, PageTabs } from '@/components/layout/PageTabs';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

/**
 * Props for DestinationSubTabLayout.
 */
export interface DestinationSubTabLayoutProps {
    /** Destination ID — used to build the PageTabs basePath. */
    readonly destinationId: string;
    /**
     * Display name of the destination. Shown as the page `<h1>` and used to
     * resolve the entity segment in the breadcrumb. While unknown the heading
     * says the kind of record, never its id.
     */
    readonly entityName?: string;
    /** Content rendered below the tabs. */
    readonly children: ReactNode;
}

/**
 * Shared layout for destination sub-tab routes (accommodations, attractions,
 * events). Adds the breadcrumb and the entity-context `<h1>` that axe found
 * missing (page-has-heading-one residual from SPEC-136), so an operator
 * landing on a deep-link tab can immediately see which destination they're
 * editing.
 *
 * Mirrors the same pattern as AccommodationSubTabLayout.
 */
export function DestinationSubTabLayout({
    destinationId,
    entityName,
    children
}: DestinationSubTabLayoutProps) {
    const { t } = useTranslations();
    // Never the id. Without data only the kind is known; a blank name is said as such.
    const displayName =
        entityName === undefined
            ? t('admin-entities.entities.destination.singular')
            : entityName.trim() || t('admin-common.entityRef.types.destination.unnamed');

    return (
        <div className="space-y-4">
            <Breadcrumbs entityContext={{ name: entityName, type: 'destination' }} />

            <h1 className="font-semibold text-2xl text-foreground">{displayName}</h1>

            <PageTabs
                tabs={destinationTabs}
                entityId={destinationId}
                basePath={`${ADMIN_ROUTES.destinations.list}/${destinationId}`}
            />

            {children}
        </div>
    );
}
