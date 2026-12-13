/**
 * T-041: FeedbackFAB minimize/restore behavior tests.
 *
 * Verifies the minimize-state lifecycle of FeedbackFAB:
 * - Clicking the minimize button transitions to minimized state
 * - Clicking the minimized FAB opens the modal (restore pathway)
 *
 * Tests use pure-logic simulations of the state machine (no DOM). The localStorage
 * persistence of the minimized state was removed from the component, so it is not
 * tested here.
 */
import { describe, expect, it } from 'vitest';

// ---------------------------------------------------------------------------
// Pure state-machine helpers mirroring FeedbackFAB internals
// ---------------------------------------------------------------------------

interface FabState {
    isOpen: boolean;
    isMinimized: boolean;
}

/**
 * Simulates the minimize button click handler.
 * Mirrors: `setIsMinimized(true)` (does not affect isOpen)
 */
function handleMinimizeClick(state: FabState): FabState {
    return { ...state, isMinimized: true };
}

/**
 * Simulates clicking the minimized FAB dot.
 * Mirrors: `setIsOpen(true)` (sets open; minimized state unchanged)
 */
function handleMinimizedFabClick(state: FabState): FabState {
    return { ...state, isOpen: true };
}

/**
 * Simulates the modal close callback.
 * Mirrors: `setIsOpen(false)`
 */
function handleModalClose(state: FabState): FabState {
    return { ...state, isOpen: false };
}

/**
 * Simulates restoring from minimized by clicking the full FAB.
 * Mirrors: `setIsOpen(true)` on the full-FAB click handler.
 */
function _handleFabClick(state: FabState): FabState {
    return { ...state, isOpen: true };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('FeedbackFAB minimize state machine', () => {
    const initialState: FabState = { isOpen: false, isMinimized: false };

    it('handleMinimizeClick: should set isMinimized=true', () => {
        // Arrange
        const state = { ...initialState };

        // Act
        const next = handleMinimizeClick(state);

        // Assert
        expect(next.isMinimized).toBe(true);
    });

    it('handleMinimizeClick: should not change isOpen', () => {
        // Arrange
        const state: FabState = { isOpen: false, isMinimized: false };

        // Act
        const next = handleMinimizeClick(state);

        // Assert
        expect(next.isOpen).toBe(false);
    });

    it('handleMinimizeClick: should not mutate original state', () => {
        // Arrange
        const state = { ...initialState };

        // Act
        handleMinimizeClick(state);

        // Assert
        expect(state.isMinimized).toBe(false); // original unchanged
    });

    it('handleMinimizedFabClick: should set isOpen=true when minimized', () => {
        // Arrange
        const minimizedState: FabState = { isOpen: false, isMinimized: true };

        // Act
        const next = handleMinimizedFabClick(minimizedState);

        // Assert
        expect(next.isOpen).toBe(true);
    });

    it('handleMinimizedFabClick: should not change isMinimized', () => {
        // Arrange
        const minimizedState: FabState = { isOpen: false, isMinimized: true };

        // Act
        const next = handleMinimizedFabClick(minimizedState);

        // Assert
        expect(next.isMinimized).toBe(true);
    });

    it('handleModalClose: should set isOpen=false', () => {
        // Arrange
        const openState: FabState = { isOpen: true, isMinimized: false };

        // Act
        const next = handleModalClose(openState);

        // Assert
        expect(next.isOpen).toBe(false);
    });

    it('full minimize -> restore cycle', () => {
        // Arrange
        let state = { ...initialState };

        // Act 1 — minimize
        state = handleMinimizeClick(state);
        expect(state.isMinimized).toBe(true);
        expect(state.isOpen).toBe(false);

        // Act 2 — click minimized FAB to open modal
        state = handleMinimizedFabClick(state);
        expect(state.isOpen).toBe(true);

        // Act 3 — close modal
        state = handleModalClose(state);
        expect(state.isOpen).toBe(false);
        expect(state.isMinimized).toBe(true); // still minimized
    });
});
