/**
 * @vitest-environment jsdom
 */
/**
 * HOS-55: the owner's texts stay text in the viewer of the photo page, opened with the real library
 * as a phone opens it. There it shortens a long description by reading it back and setting it as
 * HTML again, which undoes an escape.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initPhotoPageFilter } from '@/lib/units/photo-page-filter';

const PHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

const ATTACK =
    '<img src=x onerror=alert(1)> <a href="https://evil.example">a link</a> and quite a lot of text after it';
/** A description that starts with a dot is read as a selector of the page. */
const SELECTOR = '.secret';

const hadInnerText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText');

beforeAll(() => {
    // The library reads both once, when it is imported.
    Object.defineProperty(window.navigator, 'userAgent', { value: PHONE, configurable: true });
    // jsdom has no layout, so no `innerText`; for these texts it reads like `textContent`.
    Object.defineProperty(HTMLElement.prototype, 'innerText', {
        configurable: true,
        get(this: HTMLElement) {
            return this.textContent;
        },
        set(this: HTMLElement, value: string) {
            this.textContent = value;
        }
    });
});

afterAll(() => {
    if (!hadInnerText) Reflect.deleteProperty(HTMLElement.prototype, 'innerText');
});

const quoted = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

async function openViewer(text: string): Promise<HTMLElement> {
    document.body.innerHTML = `<div class="secret"><b>not for the viewer</b></div>
        <div class="fotos">
            <div data-photo-page-filters hidden></div>
            <div data-photo-owner="place"><a href="https://photos.example.com/a.jpg" data-photo-slide
                data-title="${quoted(text)}" data-description="${quoted(text)}"><img
                alt="${quoted(text)}"></a></div>
        </div>`;
    initPhotoPageFilter({
        root: document.querySelector<HTMLElement>('.fotos'),
        loadLightbox: async () => (await import('glightbox')).default as never
    });
    document.querySelector<HTMLAnchorElement>('.fotos a')?.click();
    return vi.waitFor(() => {
        const viewer = document.querySelector<HTMLElement>('.glightbox-container');
        if (!viewer?.querySelector('.gslide-title')) throw new Error('the viewer is not open yet');
        return viewer;
    });
}

describe('the viewer of the photo page on a phone', () => {
    it('shows the markup of a long title, description and alt as text', async () => {
        const viewer = await openViewer(ATTACK);

        expect(viewer.querySelector('[onerror]')).toBeNull();
        expect(viewer.querySelector('a[href="https://evil.example"]')).toBeNull();
        expect(viewer.querySelector('.gslide-title')?.textContent).toBe(ATTACK);
        expect(viewer.querySelector('.gslide-desc')?.textContent).toBe(ATTACK);
    });

    it('does not take a text that starts with a dot as a selector of the page', async () => {
        const viewer = await openViewer(SELECTOR);

        expect(viewer.textContent).not.toContain('not for the viewer');
        expect(viewer.querySelector('.gslide-desc')?.textContent).toBe(SELECTOR);
    });
});
