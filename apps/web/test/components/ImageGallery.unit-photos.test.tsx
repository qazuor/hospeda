/**
 * @vitest-environment jsdom
 */
/**
 * HOS-55 (AC-8.5): the gallery of a complex or hotel filtered by its chips, and "See its photos" on
 * the unit cards.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageGallery } from '@/components/ImageGallery.client';

const photos = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => ({
        url: `https://photos.example.com/${prefix}-${index + 1}.jpg`,
        alt: `${prefix} ${index + 1}`
    }));

const PLACE = photos('place', 6);
const UNIT_PHOTOS = {
    placeLabel: 'El complejo',
    groups: [
        { id: 'coral', label: 'Cabaña Coral', images: photos('coral', 3) },
        { id: 'loft', label: 'Loft', images: photos('loft', 1) }
    ]
};

/** The card buttons as the server sends them: hidden. */
function addCardButtons(): HTMLButtonElement[] {
    const cards = document.createElement('div');
    cards.innerHTML = ['coral', 'loft', 'dorm']
        .map((id) => `<button type="button" data-unit-photos="${id}" hidden>${id}</button>`)
        .join('');
    document.body.append(cards);
    return [...cards.querySelectorAll('button')];
}

const gallery = (props: Partial<Parameters<typeof ImageGallery>[0]> = {}) => (
    <ImageGallery
        images={PLACE}
        unitPhotos={UNIT_PHOTOS}
        locale="es"
        mobileTrack
        viewAllHref="/es/alojamientos/x/fotos/"
        {...props}
    />
);

const chip = (id: string): HTMLButtonElement =>
    document.querySelector(`[data-photo-filter="${id}"]`) as HTMLButtonElement;

/** The photos of the swipe track, which holds every photo of the filter. */
const slides = (): (string | null)[] =>
    [...document.querySelectorAll('section img')].map((img) => img.getAttribute('alt'));

const counter = (): string | null | undefined =>
    document.querySelector('[data-gallery-root] [aria-atomic="true"]')?.textContent;

beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
    // React takes its own nodes away before the page is emptied.
    cleanup();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
});

describe('the chips of a gallery with photos of units', () => {
    it('names each chip with its count, one photo in singular, all pressed first', () => {
        render(gallery());

        const group = screen.getByRole('group', { name: 'Mostrar fotos de' });
        const names = within(group)
            .getAllByRole('button')
            .map((button) => button.textContent?.replace(/\s+/g, ' ').trim());
        expect(names).toEqual([
            'Todas 10 fotos',
            'El complejo 6 fotos',
            'Cabaña Coral 3 fotos',
            'Loft 1 foto'
        ]);
        expect(screen.getByRole('button', { name: /Todas\s*10 fotos/ })).toBe(chip('all'));
        expect(chip('all').getAttribute('aria-pressed')).toBe('true');
        expect(chip('coral').getAttribute('aria-pressed')).toBe('false');
        expect(slides()).toHaveLength(10);
    });

    it('shows only the photos of the chip everywhere: track, counter, button and viewer', () => {
        render(gallery());

        fireEvent.click(chip('coral'));

        expect(chip('coral').getAttribute('aria-pressed')).toBe('true');
        expect(chip('all').getAttribute('aria-pressed')).toBe('false');
        expect(slides()).toEqual(['coral 1', 'coral 2', 'coral 3']);
        expect(counter()).toBe('1/3');
        const seeAll = screen.getByRole('button', { name: 'Ver las 3 fotos' });
        // The photo page still holds every photo, so its link stays.
        expect(screen.getByRole('link', { name: /Ver las fotos en una página/ })).toBeTruthy();

        fireEvent.click(seeAll);
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByText('1/3')).toBeTruthy();
        fireEvent.keyDown(document, { key: 'ArrowLeft' });
        expect(within(dialog).getByText('3/3')).toBeTruthy();
        expect(dialog.querySelector('img[alt="coral 3"]')).toBeTruthy();
    });

    it('starts at the first photo after the filter changes', () => {
        let report: IntersectionObserverCallback = () => {};
        vi.stubGlobal(
            'IntersectionObserver',
            class {
                constructor(callback: IntersectionObserverCallback) {
                    report = callback;
                }
                observe() {}
                disconnect() {}
            }
        );
        render(gallery());
        const track = document.querySelector('section') as HTMLElement;
        Object.defineProperty(track, 'clientWidth', { value: 300 });
        act(() => {
            report(
                [
                    { isIntersecting: true, intersectionRatio: 1, target: track.children[8] }
                ] as unknown as IntersectionObserverEntry[],
                {} as IntersectionObserver
            );
        });
        expect(counter()).toBe('9/10');

        fireEvent.click(chip('coral'));

        expect(counter()).toBe('1/3');
        expect(document.querySelector('section')).not.toBe(track);
    });

    it('keeps the chip pressed when it is pressed again', () => {
        render(gallery());

        fireEvent.click(chip('loft'));
        fireEvent.click(chip('loft'));

        expect(chip('loft').getAttribute('aria-pressed')).toBe('true');
        expect(slides()).toEqual(['loft 1']);
    });

    it('works for a complex whose only photos are the ones of its units', () => {
        render(gallery({ images: [] }));

        expect(slides()).toHaveLength(4);
        expect(chip('place')).toBeNull();
    });

    it('has no chips and touches no card for a common listing', () => {
        const [coral] = addCardButtons();

        render(gallery({ unitPhotos: undefined }));

        expect(screen.queryByRole('group', { name: 'Mostrar fotos de' })).toBeNull();
        expect(slides()).toHaveLength(6);
        expect(coral?.hidden).toBe(true);
    });
});

describe('"See its photos" on a unit card', () => {
    it('is shown only for a group with a chip, and hidden again without the gallery', () => {
        const [coral, loft, dorm] = addCardButtons();

        const view = render(gallery());
        expect([coral?.hidden, loft?.hidden, dorm?.hidden]).toEqual([false, false, true]);

        view.unmount();
        expect([coral?.hidden, loft?.hidden]).toEqual([true, true]);
    });

    it('picks the chip of the group, goes up to the gallery and focuses the chip', () => {
        const [coral] = addCardButtons();
        render(gallery());
        const pressedAtFocus: (string | null)[] = [];
        chip('coral').addEventListener('focus', () =>
            pressedAtFocus.push(chip('coral').getAttribute('aria-pressed'))
        );
        const frame = vi.spyOn(window, 'requestAnimationFrame');

        act(() => {
            coral?.click();
        });

        expect(slides()).toEqual(['coral 1', 'coral 2', 'coral 3']);
        expect(document.activeElement).toBe(chip('coral'));
        // Already pressed when it takes the focus: a screen reader says it right.
        expect(pressedAtFocus).toEqual(['true']);
        expect(frame).toHaveBeenCalled();
    });
});
