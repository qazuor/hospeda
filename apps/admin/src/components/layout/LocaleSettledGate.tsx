/**
 * @file LocaleSettledGate.tsx
 * Holds back a screen's copy until the panel's language is final (HOS-2788).
 */

import type { ReactNode } from 'react';
import { useAdminLocaleSettled } from '@/contexts/admin-locale-context';

/** Props for {@link LocaleSettledGate}. */
export interface LocaleSettledGateProps {
    /** The screen to show once the language is final. */
    readonly children: ReactNode;
}

/**
 * Renders a neutral placeholder, with no text, until the account's live profile has told the panel
 * which language to use, then renders the screen. Without it a screen is painted in the language of
 * the session cookie (Spanish when the cookie is stale) and switches a moment later. The profile is
 * cached for minutes, so the placeholder shows at most on the first screen of a visit.
 *
 * @param props - {@link LocaleSettledGateProps}
 * @returns The placeholder while the language is not final, the children afterwards.
 */
export function LocaleSettledGate({ children }: LocaleSettledGateProps) {
    const settled = useAdminLocaleSettled();
    if (!settled)
        return (
            <div
                aria-busy="true"
                data-testid="locale-pending"
                className="h-32 animate-pulse rounded-md bg-muted"
            />
        );
    return <>{children}</>;
}
