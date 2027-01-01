/**
 * @vitest-environment jsdom
 */
/**
 * HOS-55 (AC-8.5): the chips of the photo page of a complex or hotel. The server sends every photo;
 * the script hides and the viewer walks only what is on show.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initPhotoPageFilter } from '@/lib/units/photo-page-filter';

function cell(owner: string, name: string, extra = ''): string {
    return `<div data-photo-owner="${owner}"><a href="https://photos.example.com/${name}.jpg"
        data-photo-slide ${extra}><img alt="${name}"></a></div>`;
}

function page(): HTMLElement {
    document.body.innerHTML = `<div class="fotos">
        <div data-photo-page-filters hidden>
            <button data-photo-filter="all" aria-pressed="true">All</button>
            <button data-photo-filter="place" aria-pressed="false">Place</button>
            <button data-photo-filter="coral" aria-pressed="false">Coral</button>
        </div>
        <p data-photo-count="Fotos">Fotos (3)</p>
        <div data-photo-label="Ver foto {n}">
            ${cell('place', 'place-1')}
            ${cell('coral', 'coral-1', 'data-title="<img src=x>" data-description="a & b"')}
            ${cell('coral', 'coral-2')}
            ${cell('place', 'video', 'data-type="video" data-title="Recorrido &lt;b&gt;" data-description="Por el parque"')}
        </div>
    </div>`;
    return document.querySelector('.fotos') as HTMLElement;
}

const viewer = { setElements: vi.fn(), openAt: vi.fn(), on: vi.fn() };
const create = vi.fn(() => viewer);
const loadLightbox = vi.fn(async () => create);

const chip = (id: string) =>
    document.querySelector(`[data-photo-filter="${id}"]`) as HTMLButtonElement;
const link = (name: string) =>
    document.querySelector(`img[alt="${name}"]`)?.closest('a') as HTMLAnchorElement;
const shown = () =>
    [...document.querySelectorAll<HTMLElement>('[data-photo-owner]')]
        .filter((item) => !item.hidden)
        .map((item) => item.querySelector('img')?.alt);

beforeEach(() => {
    vi.clearAllMocks();
});

describe('initPhotoPageFilter', () => {
    it('shows the chips, and with each one only its photos and their count', () => {
        initPhotoPageFilter({ root: page(), loadLightbox });
        expect(document.querySelector<HTMLElement>('[data-photo-page-filters]')?.hidden).toBe(
            false
        );

        chip('coral').click();

        expect(shown()).toEqual(['coral-1', 'coral-2']);
        expect(chip('coral').getAttribute('aria-pressed')).toBe('true');
        expect(chip('all').getAttribute('aria-pressed')).toBe('false');
        expect(document.querySelector('[data-photo-count]')?.textContent).toBe('Fotos (2)');
        expect(link('coral-2').getAttribute('aria-label')).toBe('Ver foto 2');

        chip('place').click();
        expect(shown()).toEqual(['place-1', 'video']);
        // A video is shown but is not a photo to count.
        expect(document.querySelector('[data-photo-count]')?.textContent).toBe('Fotos (1)');

        chip('all').click();
        expect(shown()).toHaveLength(4);
    });

    it('opens the viewer over the photos on show, with the owner text as text', async () => {
        initPhotoPageFilter({ root: page(), loadLightbox });
        chip('coral').click();

        link('coral-2').click();
        await vi.waitFor(() => expect(viewer.openAt).toHaveBeenCalledWith(1));

        const [slides] = viewer.setElements.mock.calls[0] as [Record<string, unknown>[]];
        expect(slides.map(({ alt }) => alt)).toEqual(['coral-1', 'coral-2']);
        expect(slides[0]).toMatchObject({
            type: 'image',
            title: '&#60;img src=x&#62;',
            description: 'a &#38; b'
        });

        // A new filter, and the viewer starts from its own list.
        chip('place').click();
        link('video').click();
        await vi.waitFor(() => expect(viewer.openAt).toHaveBeenLastCalledWith(1));
        expect(viewer.setElements.mock.calls[1]?.[0][1]).toEqual({
            href: 'https://photos.example.com/video.jpg',
            type: 'video',
            title: 'Recorrido &#60;b&#62;',
            description: 'Por el parque'
        });
        expect(create).toHaveBeenCalledTimes(1);
    });

    it('binds once, and does nothing on a page without chips', () => {
        const root = page();
        const add = vi.spyOn(root, 'addEventListener');
        initPhotoPageFilter({ root, loadLightbox });
        initPhotoPageFilter({ root, loadLightbox });
        expect(add).toHaveBeenCalledTimes(1);

        document.body.innerHTML = '<div class="fotos"><a data-glightbox href="/x">x</a></div>';
        const common = document.querySelector('.fotos') as HTMLElement;
        const listen = vi.spyOn(common, 'addEventListener');
        initPhotoPageFilter({ root: common, loadLightbox });
        expect(listen).not.toHaveBeenCalled();
    });
});
