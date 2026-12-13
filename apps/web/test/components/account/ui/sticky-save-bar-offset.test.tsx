/**
 * @file sticky-save-bar-offset.test.tsx
 * @description HOS-2756 visual review: with the tab bar now on editor pages, the
 * StickySaveBar publishes its height as `--account-save-bar-offset` while it is
 * shown, so the Toast region and the shell spacer clear it. Clean and contained
 * bars publish nothing, and the value goes away with the bar.
 */

import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    SAVE_BAR_OFFSET_VAR,
    StickySaveBar
} from '../../../../src/components/account/ui/StickySaveBar';

const root = document.documentElement;
const offset = () => root.style.getPropertyValue(SAVE_BAR_OFFSET_VAR);

afterEach(() => {
    vi.restoreAllMocks();
    root.style.removeProperty(SAVE_BAR_OFFSET_VAR);
});

function renderBar(props: Partial<Parameters<typeof StickySaveBar>[0]> = {}) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        height: 71.4
    } as DOMRect);
    return render(
        <StickySaveBar
            status="dirty"
            onSave={() => {}}
            onDiscard={() => {}}
            locale="es"
            {...props}
        />
    );
}

describe('StickySaveBar offset', () => {
    it('publishes its rounded-up height while dirty', () => {
        renderBar();
        expect(offset()).toBe('72px');
    });

    it('publishes nothing while clean', () => {
        renderBar({ status: 'clean' });
        expect(offset()).toBe('');
    });

    it('publishes nothing for the contained preview', () => {
        renderBar({ contained: true });
        expect(offset()).toBe('');
    });

    it('clears the value when the form goes clean again', () => {
        const view = renderBar();
        view.rerender(
            <StickySaveBar
                status="clean"
                onSave={() => {}}
                onDiscard={() => {}}
                locale="es"
            />
        );
        expect(offset()).toBe('');
    });

    it('clears the value on unmount', () => {
        const view = renderBar();
        view.unmount();
        expect(offset()).toBe('');
    });
});
