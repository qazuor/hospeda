/**
 * @file hard-navigate.test.ts
 * @description The full page load behind every cross-language navigation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hardNavigate } from '@/lib/hard-navigate';

const HREF = 'https://hospeda.test/es/a/#b';
const location = { href: HREF, assign: vi.fn(), replace: vi.fn(), reload: vi.fn() };

describe('hardNavigate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('window', { location });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('adds a history entry by default', () => {
        hardNavigate({ href: '/en/a/' });
        expect(location.assign).toHaveBeenCalledExactlyOnceWith('/en/a/');
        expect(location.replace).not.toHaveBeenCalled();
    });

    it('replaces the entry when asked', () => {
        hardNavigate({ href: '/en/a/', replace: true });
        expect(location.replace).toHaveBeenCalledExactlyOnceWith('/en/a/');
        expect(location.assign).not.toHaveBeenCalled();
    });

    it('reloads when the target is already in the address bar, fragment included', () => {
        hardNavigate({ href: HREF, replace: true });
        expect(location.reload).toHaveBeenCalledTimes(1);
        expect(location.replace).not.toHaveBeenCalled();
    });
});
