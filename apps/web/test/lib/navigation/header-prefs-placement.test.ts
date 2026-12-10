import { describe, expect, it, vi } from 'vitest';
import {
    applyHeaderPrefsPlacement,
    isRowOverflowing,
    resolvePrefsPlacement
} from '../../../src/lib/navigation/header-prefs-placement';

describe('isRowOverflowing', () => {
    const fits = {
        rowScrollWidth: 1000,
        rowClientWidth: 1000,
        docScrollWidth: 1280,
        docClientWidth: 1280
    };

    it('is false when nothing is wider than its box', () => {
        expect(isRowOverflowing(fits)).toBe(false);
    });

    it('is true when the row content is wider than the row', () => {
        expect(isRowOverflowing({ ...fits, rowScrollWidth: 1001 })).toBe(true);
    });

    it('is true when the page scrolls horizontally', () => {
        expect(isRowOverflowing({ ...fits, docScrollWidth: 1281 })).toBe(true);
    });
});

describe('resolvePrefsPlacement', () => {
    it('puts the switchers in the menu below the desktop breakpoint without measuring', () => {
        const probe = vi.fn(() => false);

        const placement = resolvePrefsPlacement({
            viewportWidth: 1024,
            overflowsWithPrefsInBar: probe
        });

        expect(placement).toBe('menu');
        expect(probe).not.toHaveBeenCalled();
    });

    it('keeps them in the bar when they fit', () => {
        expect(
            resolvePrefsPlacement({ viewportWidth: 1440, overflowsWithPrefsInBar: () => false })
        ).toBe('bar');
    });

    it('moves them to the menu when the bar overflows', () => {
        expect(
            resolvePrefsPlacement({ viewportWidth: 1280, overflowsWithPrefsInBar: () => true })
        ).toBe('menu');
    });
});

describe('applyHeaderPrefsPlacement', () => {
    function setup({ rowScroll, rowClient }: { rowScroll: number; rowClient: number }) {
        const header = document.createElement('header');
        const row = document.createElement('div');
        row.className = 'header__inner';
        header.append(row);
        Object.defineProperty(row, 'scrollWidth', { value: rowScroll, configurable: true });
        Object.defineProperty(row, 'clientWidth', { value: rowClient, configurable: true });
        const root = document.documentElement;
        Object.defineProperty(root, 'clientWidth', { value: 1280, configurable: true });
        Object.defineProperty(root, 'scrollWidth', { value: 1280, configurable: true });
        return header;
    }

    it('writes data-prefs="bar" when the row fits', () => {
        const header = setup({ rowScroll: 1000, rowClient: 1000 });

        const placement = applyHeaderPrefsPlacement({ header, doc: document });

        expect(placement).toBe('bar');
        expect(header.getAttribute('data-prefs')).toBe('bar');
    });

    it('writes data-prefs="menu" when the row overflows', () => {
        const header = setup({ rowScroll: 1100, rowClient: 1000 });

        const placement = applyHeaderPrefsPlacement({ header, doc: document });

        expect(placement).toBe('menu');
        expect(header.getAttribute('data-prefs')).toBe('menu');
    });

    it('measures with the bar placement applied', () => {
        const header = setup({ rowScroll: 1100, rowClient: 1000 });
        header.setAttribute('data-prefs', 'menu');
        let seenDuringMeasure: string | null = null;
        const row = header.querySelector('.header__inner') as HTMLElement;
        Object.defineProperty(row, 'scrollWidth', {
            get: () => {
                seenDuringMeasure = header.getAttribute('data-prefs');
                return 1100;
            },
            configurable: true
        });

        applyHeaderPrefsPlacement({ header, doc: document });

        expect(seenDuringMeasure).toBe('bar');
    });
});
