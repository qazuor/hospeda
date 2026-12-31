import type { TranslationKey } from '@repo/i18n';
import type { ComponentType, ReactNode } from 'react';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';

/** Input of {@link settingsRouteComponent}. */
export interface SettingsRouteComponentInput {
    /** i18n key of the page title. */
    readonly titleKey: TranslationKey;
    /** Settings screen shown inside the layout. */
    readonly Page: ComponentType;
}

/**
 * Builds the component of a settings route: one screen inside the sidebar layout.
 *
 * @param input - Title key and screen
 * @returns The route component
 */
export function settingsRouteComponent({
    titleKey,
    Page
}: SettingsRouteComponentInput): () => ReactNode {
    return function SettingsRoute() {
        return (
            <SidebarPageLayout titleKey={titleKey}>
                <Page />
            </SidebarPageLayout>
        );
    };
}
