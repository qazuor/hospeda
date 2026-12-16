/**
 * @file compare-store.verticals.test.ts
 * @description HOS-3128: the comparison store is one independent store per
 * vertical. A comparison never mixes verticals: selections, compare mode and
 * persistence are isolated, and leaving a vertical's section clears only the
 * verticals the path is not inside.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCompareModeIfOutsideSection, getCompareStore } from '../../src/store/compare-store';
import {
    COMPARE_VERTICAL_CONFIG,
    COMPARE_VERTICALS,
    compareKey,
    comparePagePath
} from '../../src/store/compare-verticals';

const reset = (): void => {
    for (const vertical of COMPARE_VERTICALS) {
        getCompareStore(vertical).clear();
        getCompareStore(vertical).setMode(false);
    }
    localStorage.clear();
};

describe('compare-store per vertical (HOS-3128)', () => {
    beforeEach(reset);
    afterEach(reset);

    it('keeps the selections of different verticals apart', () => {
        // Arrange
        const venue = getCompareStore('venue');
        const experience = getCompareStore('experience');
        const accommodation = getCompareStore('accommodation');

        // Act
        venue.add('v-1', { name: 'Parrilla' });
        experience.add('e-1');
        experience.add('e-2');

        // Assert
        expect(venue.getSnapshot().ids).toEqual(['v-1']);
        expect(experience.getSnapshot().ids).toEqual(['e-1', 'e-2']);
        expect(accommodation.getSnapshot().ids).toEqual([]);
        expect(venue.has('e-1')).toBe(false);
    });

    it('does not notify the subscribers of another vertical', () => {
        // Arrange
        const listener = vi.fn();
        const unsubscribe = getCompareStore('accommodation').subscribe(listener);

        // Act
        getCompareStore('venue').add('v-1');
        getCompareStore('experience').setMode(true);

        // Assert
        expect(listener).not.toHaveBeenCalled();
        unsubscribe();
    });

    it('persists each vertical under its own keys and leaves the accommodation keys as they were', () => {
        // Act
        getCompareStore('accommodation').add('a-1');
        getCompareStore('venue').add('v-1');
        getCompareStore('experience').add('e-1');
        getCompareStore('venue').setMode(true);

        // Assert
        expect(localStorage.getItem('hospeda:compare:v1')).toBe(JSON.stringify(['a-1']));
        expect(localStorage.getItem('hospeda:compare:venue:v1')).toBe(JSON.stringify(['v-1']));
        expect(localStorage.getItem('hospeda:compare:experience:v1')).toBe(JSON.stringify(['e-1']));
        expect(localStorage.getItem('hospeda:compare:venue:mode:v1')).toBe('true');
        expect(localStorage.getItem('hospeda:compare:mode:v1')).toBeNull();
    });

    it('restores a vertical from its own storage keys on load', () => {
        // Arrange
        localStorage.setItem('hospeda:compare:experience:v1', JSON.stringify(['e-9']));
        localStorage.setItem('hospeda:compare:experience:savedAt:v1', JSON.stringify(Date.now()));

        // Act
        getCompareStore('experience').loadFromStorage();

        // Assert
        expect(getCompareStore('experience').getSnapshot().ids).toEqual(['e-9']);
        expect(getCompareStore('venue').getSnapshot().ids).toEqual([]);
    });

    it('keeps compare mode independent per vertical', () => {
        // Act
        getCompareStore('venue').toggleMode();

        // Assert
        expect(getCompareStore('venue').getModeSnapshot()).toBe(true);
        expect(getCompareStore('accommodation').getModeSnapshot()).toBe(false);
        expect(getCompareStore('experience').getModeSnapshot()).toBe(false);
    });

    it('clears only the verticals the path is outside of', () => {
        // Arrange
        for (const vertical of COMPARE_VERTICALS) {
            getCompareStore(vertical).add(`${vertical}-1`);
            getCompareStore(vertical).setMode(true);
        }

        // Act
        clearCompareModeIfOutsideSection('/es/comer-y-salir/parrilla-x/');

        // Assert
        expect(getCompareStore('venue').getSnapshot().ids).toEqual(['venue-1']);
        expect(getCompareStore('venue').getModeSnapshot()).toBe(true);
        expect(getCompareStore('accommodation').getSnapshot().ids).toEqual([]);
        expect(getCompareStore('accommodation').getModeSnapshot()).toBe(false);
        expect(getCompareStore('experience').getSnapshot().ids).toEqual([]);
    });

    it('keeps a vertical selection on its comparison page and clears all of them elsewhere', () => {
        // Arrange
        getCompareStore('experience').add('e-1');

        // Act / Assert
        clearCompareModeIfOutsideSection('/en/experiencias/comparar/');
        expect(getCompareStore('experience').getSnapshot().ids).toEqual(['e-1']);
        clearCompareModeIfOutsideSection('/es/mi-cuenta/');
        expect(getCompareStore('experience').getSnapshot().ids).toEqual([]);
    });
});

describe('compare vertical config (HOS-3128)', () => {
    it('gives every vertical its own section, namespace and storage infix', () => {
        const configs = COMPARE_VERTICALS.map((vertical) => COMPARE_VERTICAL_CONFIG[vertical]);

        expect(new Set(configs.map((c) => c.section)).size).toBe(3);
        expect(new Set(configs.map((c) => c.i18nPrefix)).size).toBe(3);
        expect(new Set(configs.map((c) => c.storageInfix)).size).toBe(3);
    });

    it('builds the comparison page path and the namespaced i18n key', () => {
        expect(comparePagePath('accommodation')).toBe('alojamientos/comparar');
        expect(comparePagePath('venue')).toBe('comer-y-salir/comparar');
        expect(comparePagePath('experience')).toBe('experiencias/comparar');
        expect(compareKey({ vertical: 'venue', key: 'bar.title' })).toBe(
            'venue.comparison.bar.title'
        );
    });
});
