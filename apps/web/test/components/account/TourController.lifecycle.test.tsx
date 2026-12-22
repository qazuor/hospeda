/**
 * @file TourController.lifecycle.test.tsx
 * @description HOS-1856: the tour must survive the state updates that happen
 * right after `drive()`, and the driver must only die with `onDestroyStarted`
 * or on unmount.
 *
 * Before the fix, `setIsRunning(true)` / `setShouldStart(false)` changed the
 * start effect's dependencies, React ran that effect's cleanup, and the
 * cleanup destroyed the driver while the popover was still opening.
 */

import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TourController } from '@/components/account/TourController.client';

const { driverMock, driveMock, destroyMock, filterStepsMock, tourState } = vi.hoisted(() => {
    const drive = vi.fn();
    const destroy = vi.fn();
    const hasNextStep = vi.fn(() => true);
    const driver = vi.fn((_config: { readonly steps?: readonly unknown[] }) => ({
        drive,
        destroy,
        hasNextStep
    }));

    const filterSteps = vi.fn();

    return {
        driverMock: driver,
        driveMock: drive,
        destroyMock: destroy,
        filterStepsMock: filterSteps,
        // Stable identities: a fresh `markSeen` per render would re-run the start
        // effect through `handleComplete` and hide what this file asserts.
        tourState: {
            isLoading: false,
            error: null,
            hasSeen: () => false,
            markSeen: vi.fn()
        }
    };
});

vi.mock('@/hooks/use-cookie-consent-decided', () => ({ useCookieConsentDecided: () => true }));

vi.mock('@/lib/load-driver', () => ({ driver: driverMock }));

// Pass-through spy: it runs once per run of the start effect, before the driver loads.
vi.mock('@/lib/tour-driver', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/tour-driver')>();
    return {
        ...actual,
        filterStepsPresentOnPage: (...args: Parameters<typeof actual.filterStepsPresentOnPage>) => {
            filterStepsMock();
            return actual.filterStepsPresentOnPage(...args);
        }
    };
});

vi.mock('@/hooks/use-tour-state', () => ({
    useTourState: () => tourState
}));

describe('TourController — driver lifecycle (HOS-1856)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = `
            <a data-tour="comercio-listings"></a>
            <div data-tour="listings"></div>
            <div data-tour="listing-views"></div>
        `;
    });

    afterEach(() => {
        cleanup();
        document.body.innerHTML = '';
    });

    it('keeps the driver alive after it starts and destroys it on unmount', async () => {
        const { unmount } = render(
            <TourController
                locale="es"
                userRoles={['VENUE_OWNER']}
                page="venue"
            />
        );

        await waitFor(() => expect(driveMock).toHaveBeenCalledTimes(1));

        // The bug: the post-`drive()` state updates re-ran the start effect and
        // its cleanup destroyed the driver immediately.
        expect(destroyMock).not.toHaveBeenCalled();

        unmount();

        expect(destroyMock).toHaveBeenCalledTimes(1);
    });

    it('does not re-run the start effect on re-render (HOS-3198)', async () => {
        // `createTranslations` returns a new `t` on every call, so a `t` in the
        // effect dependencies cancels and restarts an in-flight start.
        // A fresh element each time: React bails out of re-rendering the same one.
        const renderController = () => (
            <TourController
                locale="es"
                userRoles={['VENUE_OWNER']}
                page="venue"
            />
        );
        const view = render(renderController());
        view.rerender(renderController());
        view.rerender(renderController());

        await waitFor(() => expect(driveMock).toHaveBeenCalledTimes(1));

        expect(filterStepsMock).toHaveBeenCalledTimes(1);
    });
});
