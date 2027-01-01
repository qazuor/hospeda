/**
 * @file Entity Routes Factory
 *
 * Factory functions for creating standardized entity route components.
 * Provides reusable error and pending components, plus type definitions
 * for consistent entity page hook implementations.
 *
 * @example
 * ```tsx
 * // In routes/_authed/accommodations/$id.tsx
 * import { createErrorComponent, createPendingComponent } from '@/lib/factories';
 *
 * export const Route = createFileRoute('/_authed/accommodations/$id')({
 *     component: AccommodationViewPage,
 *     errorComponent: createErrorComponent('Accommodation'),
 *     pendingComponent: createPendingComponent(),
 * });
 * ```
 */

import { LoaderIcon, PreviousIcon } from '@repo/icons';
import { useQueryClient } from '@tanstack/react-query';
import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { getFriendlyErrorInfo, isApiError, reportComponentError } from '@/lib/errors';

/**
 * Default error component styles
 */
const ERROR_STYLES = {
    container: 'flex min-h-[400px] flex-col items-center justify-center space-y-4',
    content: 'text-center',
    title: 'font-semibold text-2xl text-foreground',
    message: 'mt-2 whitespace-pre-line text-muted-foreground',
    actions: 'flex flex-wrap justify-center gap-2',
    icon: 'mr-2 h-4 w-4'
} as const;

/**
 * Default pending component styles
 */
const PENDING_STYLES = {
    container: 'flex min-h-[400px] items-center justify-center',
    spinner: 'h-8 w-8 animate-spin text-primary'
} as const;

/** What the router gives to an error component. */
type EntityErrorProps = Pick<ErrorComponentProps<unknown>, 'error' | 'reset'>;

/**
 * Creates a standard error component for entity routes: says what happened, offers to try
 * again and to go back, and reports the error unless the API refused with a 4xx (HOS-3921).
 *
 * @param displayName - Name of the entity (e.g., 'Accommodation'). It goes in the report only
 * @returns Error component for use in route definitions
 *
 * @example
 * ```tsx
 * export const Route = createFileRoute('/_authed/accommodations/$id')({
 *     errorComponent: createErrorComponent('Accommodation'),
 *     // ...
 * });
 * ```
 */
export function createErrorComponent(displayName: string): (props: EntityErrorProps) => ReactNode {
    return function EntityErrorComponent({ error, reset }: EntityErrorProps) {
        const { t } = useTranslations();
        const router = useRouter();
        const queryClient = useQueryClient();
        // Asking again for a record that does not exist gives the same answer.
        const isNotFound = isApiError(error) && error.status === 404;

        useEffect(() => {
            reportComponentError(error, undefined, displayName);
        }, [error]);

        const retry = () => {
            // A failed query keeps its error while it holds old data, and the page would throw
            // it again before asking.
            void queryClient.resetQueries({ predicate: (query) => query.state.status === 'error' });
            reset();
            void router.invalidate();
        };

        return (
            <div
                role="alert"
                className={ERROR_STYLES.container}
            >
                <div className={ERROR_STYLES.content}>
                    <h2 className={ERROR_STYLES.title}>
                        {t(
                            isNotFound
                                ? 'admin-common.errors.recordNotFound'
                                : 'admin-common.errors.errorLoadingPage'
                        )}
                    </h2>
                    {!isNotFound && (
                        <p className={ERROR_STYLES.message}>
                            {getFriendlyErrorInfo(error).description}
                        </p>
                    )}
                </div>
                <div className={ERROR_STYLES.actions}>
                    {!isNotFound && (
                        <Button onClick={retry}>{t('admin-common.listStates.retry')}</Button>
                    )}
                    <Button
                        variant="outline"
                        onClick={() => window.history.back()}
                    >
                        <PreviousIcon className={ERROR_STYLES.icon} />
                        {t('admin-common.errorBoundary.actions.goBack')}
                    </Button>
                </div>
            </div>
        );
    };
}

/**
 * Creates a standard pending/loading component for entity routes
 *
 * @returns Pending component for use in route definitions
 *
 * @example
 * ```tsx
 * export const Route = createFileRoute('/_authed/accommodations/$id')({
 *     pendingComponent: createPendingComponent(),
 *     // ...
 * });
 * ```
 */
export function createPendingComponent(): () => ReactNode {
    return function EntityPendingComponent() {
        return (
            <div className={PENDING_STYLES.container}>
                <LoaderIcon className={PENDING_STYLES.spinner} />
            </div>
        );
    };
}

/**
 * Pre-built error and pending components
 * Use these directly when a simple, unnamed component is sufficient
 */
export const RouteComponents = {
    /** Generic error component */
    Error: createErrorComponent('RouteComponents'),

    /** Generic pending/loading component */
    Pending: () => (
        <div className={PENDING_STYLES.container}>
            <LoaderIcon className={PENDING_STYLES.spinner} />
        </div>
    )
} as const;

/**
 * Standard loader function for entity routes
 * Extracts entity ID from params and returns it
 *
 * @example
 * ```tsx
 * export const Route = createFileRoute('/_authed/accommodations/$id')({
 *     loader: createEntityLoader(),
 *     // ...
 * });
 *
 * // Access in component
 * const { entityId } = Route.useLoaderData();
 * ```
 */
export function createEntityLoader(): (args: {
    params: { id: string };
}) => Promise<{ entityId: string }> {
    return async ({ params }) => ({
        entityId: params.id
    });
}

/**
 * Creates both error and pending components for an entity
 * Convenience function for typical route setup
 *
 * @param displayName - Display name for the entity
 * @returns Object with error and pending components
 *
 * @example
 * ```tsx
 * const { errorComponent, pendingComponent } = createRouteComponents('Accommodation');
 *
 * export const Route = createFileRoute('/_authed/accommodations/$id')({
 *     component: AccommodationViewPage,
 *     errorComponent,
 *     pendingComponent,
 * });
 * ```
 */
export function createRouteComponents(displayName: string) {
    return {
        errorComponent: createErrorComponent(displayName),
        pendingComponent: createPendingComponent()
    };
}

/**
 * Configuration type for entity page hooks
 * Ensures consistent return types across all entity page hooks
 */
export interface EntityPageHookConfig<TEntity = Record<string, unknown>> {
    /** Current mode (view or edit) */
    mode: 'view' | 'edit';
    /** Function to set mode */
    setMode: (mode: 'view' | 'edit') => void;
    /** Switch to view mode */
    switchToView: () => void;
    /** Switch to edit mode */
    switchToEdit: () => void;
    /** Entity data */
    entity: TEntity | undefined;
    /** Loading state */
    isLoading: boolean;
    /** Error state */
    error: Error | null;
    /** Sections configuration */
    sections: readonly unknown[];
    /** Entity config for view/edit sections */
    entityConfig: {
        viewSections: readonly unknown[];
        editSections: readonly unknown[];
        metadata?: Record<string, unknown>;
    };
    /** User permissions */
    userPermissions: readonly string[];
    /** Permission checks */
    canView: boolean;
    canEdit: boolean;
    /** Navigation helpers */
    goToList: () => void;
    goToView: () => void;
    goToEdit: () => void;
    /** Update mutation */
    updateMutation: {
        mutateAsync: (values: Record<string, unknown>) => Promise<unknown>;
        isLoading: boolean;
    };
}

/**
 * Type helper for creating entity page hooks with consistent interfaces
 *
 * @example
 * ```tsx
 * // In features/destinations/hooks/useDestinationPage.ts
 * import type { EntityPageHookConfig } from '@/lib/factories';
 *
 * export function useDestinationPage(id: string): EntityPageHookConfig<Destination> {
 *     // ... implementation
 * }
 * ```
 */
export type CreateEntityPageHook<TEntity = Record<string, unknown>> = (
    id: string
) => EntityPageHookConfig<TEntity>;
