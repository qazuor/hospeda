/**
 * TourAutoTrigger — headless component that auto-fires the appropriate tour.
 *
 * Mounted inside `AppLayout` (below the `_authed` guard area) so the router,
 * auth context, and TourProvider are always available. Renders `null` — no
 * visual output.
 *
 * ## Decision logic (§7.6, D13)
 *
 * On each unique `[pathname, isLoaded, role]` combination the component:
 * 1. Bails when `!isLoaded` (still loading, or the read failed), `isRunning`,
 *    or `!role`.
 * 2. Calls `decideAutoTrigger` with the full tour catalog and seen-state.
 * 3. Dispatches the action:
 *    - `'welcome'` — double-rAF then `startTour` (ensures `data-tour` targets
 *      are painted before driver.js queries the DOM).
 *    - `'welcome-redirect'` (D13) — navigates to `dashboardRoute` via the
 *      TanStack router. The NEXT effect run (on the dashboard pathname) fires
 *      the tour. Does NOT call `startTour` pre-redirect.
 *    - `'contextual'` — double-rAF then `startTour`.
 *    - `'none'` — no-op.
 *
 * ## Strict-mode double-fire guard
 *
 * A `useRef` latch keyed per pathname prevents the same pathname from triggering
 * twice. React 19 strict mode mounts effects twice in development; the latch
 * ensures the second run is a no-op.
 *
 * ## Home route resolution
 *
 * The home route comes from `ADMIN_HOME_PATH` (`lib/nav/admin-home-path.ts`),
 * the one place that defines where the panel opens (HOS-4206). It is passed to
 * `decideAutoTrigger` as `dashboardRoute`.
 *
 * @module components/tour/TourAutoTrigger
 * @see apps/admin/src/lib/tour/decide-auto-trigger.ts — decision function
 * @see apps/admin/src/hooks/use-admin-tour-state.ts   — seen-state
 * @see apps/admin/src/hooks/use-tours.ts              — useWelcomeTourPending
 * @see apps/admin/src/contexts/tour-context.tsx       — startTour
 * @see SPEC-174 §7.6, D9, D12, D13
 */

import { useLocation, useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { validatedConfig } from '@/config/ia/validate';
import { useTour } from '@/contexts/tour-context';
import { useAdminTourState } from '@/hooks/use-admin-tour-state';
import { useAuthContext } from '@/hooks/use-auth-context';
import { resolvePrimaryTourRole } from '@/hooks/use-tours';
import { ADMIN_HOME_PATH } from '@/lib/nav/admin-home-path';
import { decideAutoTrigger } from '@/lib/tour/decide-auto-trigger';

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Headless auto-trigger component. Renders `null`.
 *
 * Mount once inside `AppLayout` (below `_authed`). The component uses
 * `useEffect` keyed on `[pathname, isLoaded, role]` to evaluate the auto-trigger
 * decision once per route + load state combination.
 */
export function TourAutoTrigger() {
    const { pathname } = useLocation();
    const router = useRouter();
    const { user } = useAuthContext();
    // HOS-296: the user holds a SET of roles; resolve the single tour-eligible
    // role via the documented multi-hat tie-break (see resolvePrimaryTourRole).
    const role = resolvePrimaryTourRole(user?.roles);
    const { isLoading, readError, hasSeen } = useAdminTourState();
    const { isRunning, startTour } = useTour();

    // A seen-state that could not be read is not "pending": acting on it took
    // the person out of the page they were editing (HOS-4463).
    const isLoaded = !isLoading && !readError;

    /**
     * Per-pathname latch set — prevents the same pathname from triggering a tour
     * twice (React 19 strict-mode double-mount guard).
     */
    const firedForPathname = useRef<Set<string>>(new Set());

    useEffect(() => {
        // --- Guard conditions ---
        if (!isLoaded) return;
        if (isRunning) return;
        if (!role) return;

        // Latch: already fired for this pathname in this mount.
        if (firedForPathname.current.has(pathname)) return;

        const decision = decideAutoTrigger({
            pathname,
            dashboardRoute: ADMIN_HOME_PATH,
            role,
            tours: validatedConfig.tours,
            hasSeen
        });

        if (decision.kind === 'none') return;

        // Set latch BEFORE async work to prevent the second strict-mode run.
        firedForPathname.current.add(pathname);

        if (decision.kind === 'welcome-redirect') {
            // D13: navigate to the panel home (HOS-4206: the home comes from
            // ADMIN_HOME_PATH, never a dashboard literal). The NEXT effect
            // invocation (on the home path) will call decideAutoTrigger again —
            // this time with kind 'welcome' — and fire the tour there. We do
            // NOT call startTour here.
            void router.navigate({ to: ADMIN_HOME_PATH });
            return;
        }

        // For 'welcome' and 'contextual': double-rAF to guarantee that all
        // data-tour targets have painted before driver.js queries the DOM.
        const { tourId } = decision;
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                startTour({ tourId, source: 'auto' });
            });
        });
    }, [pathname, isLoaded, role, isRunning, hasSeen, startTour, router]);

    return null;
}
