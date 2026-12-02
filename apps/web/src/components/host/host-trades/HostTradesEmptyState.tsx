/**
 * HostTradesEmptyState — the providers-directory empty/refusal state, usable
 * from `.astro` pages (HOS-2749).
 *
 * The kit `EmptyState` takes `icon` and `action` as React ELEMENTS. A `.astro`
 * file cannot build those: JSX written inside Astro compiles to Astro's own
 * template object, which React refuses to paint ("Objects are not valid as a
 * React child") and the page answers 500. This wrapper takes plain data
 * (an icon NAME and a link descriptor) and builds the elements on the React
 * side, so a page never has to pass JSX across the Astro/React boundary.
 *
 * @module components/host/host-trades/HostTradesEmptyState
 */

import { BuildingIcon, LockIcon } from '@repo/icons';
import { EmptyState, LinkButton } from '@/components/account/ui';
import type { HelpAnchor } from '@/components/account/ui/help-anchor';

/** Icons this state can show. */
export type HostTradesEmptyStateIcon = 'building' | 'lock';

/** Props of {@link HostTradesEmptyState}. */
export interface HostTradesEmptyStateProps {
    /** What is empty, in a few words. */
    readonly title: string;
    /** One line on what to do or why it is empty. */
    readonly description?: string;
    /** Decorative icon, by name. */
    readonly icon?: HostTradesEmptyStateIcon;
    /** Optional link action, as data (never an element). */
    readonly action?: {
        readonly href: string;
        readonly label: string;
        readonly variant?: 'primary' | 'secondary';
    };
    /** Optional help anchor. */
    readonly helpId?: HelpAnchor;
}

/**
 * Empty/refusal state for the providers directory pages.
 *
 * @param props - See {@link HostTradesEmptyStateProps}.
 * @returns The kit `EmptyState` with the icon and action built here.
 */
export function HostTradesEmptyState({
    title,
    description,
    icon,
    action,
    helpId
}: HostTradesEmptyStateProps) {
    return (
        <EmptyState
            title={title}
            description={description}
            helpId={helpId}
            icon={
                icon === 'building' ? (
                    <BuildingIcon
                        size={28}
                        aria-hidden={true}
                    />
                ) : icon === 'lock' ? (
                    <LockIcon
                        size={28}
                        aria-hidden={true}
                    />
                ) : undefined
            }
            action={
                action ? (
                    <LinkButton
                        href={action.href}
                        variant={action.variant}
                    >
                        {action.label}
                    </LinkButton>
                ) : undefined
            }
        />
    );
}
