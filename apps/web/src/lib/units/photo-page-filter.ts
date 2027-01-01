/**
 * @file photo-page-filter.ts
 * @description The chips of the photo page of a complex or hotel (HOS-55). The server draws every
 * photo; this hides the ones of the other chips and opens the full-screen viewer over the ones on
 * show. The page of a common listing has no chips and keeps the viewer of the layout.
 */

import { ALL_PHOTOS } from './gallery-filters';

/** One slide of the viewer. */
interface Slide {
    readonly href: string;
    readonly type: 'image' | 'video';
    readonly title?: string;
    readonly description?: string;
    readonly alt?: string;
}

/** The part of GLightbox this uses. */
interface Viewer {
    readonly setElements: (slides: Slide[]) => void;
    readonly openAt: (index: number) => void;
    readonly on: (event: 'close', handler: () => void) => void;
}

type LoadLightbox = () => Promise<(options: object) => unknown>;

const started = new WeakSet<HTMLElement>();

/** The viewer sets titles and descriptions as HTML; the owner wrote them as text. */
function asText(value: string | undefined): string | undefined {
    return value?.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

function toSlide(link: HTMLAnchorElement): Slide {
    const { type, title, description } = link.dataset;
    const texts = { title: asText(title), description: asText(description) };
    if (type === 'video') return { href: link.href, type: 'video', ...texts };
    return {
        href: link.href,
        type: 'image',
        ...texts,
        alt: link.querySelector('img')?.alt
    };
}

/**
 * Starts the chips. Safe to call more than once on the same page.
 *
 * @param input.root - The photo page, or `null` on any other page.
 * @param input.loadLightbox - Loads the viewer, on the first photo that is opened.
 */
export function initPhotoPageFilter({
    root,
    loadLightbox
}: {
    readonly root: HTMLElement | null;
    readonly loadLightbox: LoadLightbox;
}): void {
    const chips = root?.querySelector<HTMLElement>('[data-photo-page-filters]');
    if (!root || !chips || started.has(root)) return;
    started.add(root);
    chips.hidden = false;

    const cells = [...root.querySelectorAll<HTMLElement>('[data-photo-owner]')];
    const onShow = (): HTMLAnchorElement[] =>
        cells.flatMap((cell) => {
            const link = cell.querySelector<HTMLAnchorElement>('[data-photo-slide]');
            return !cell.hidden && link ? [link] : [];
        });

    function filter(id: string): void {
        for (const chip of root?.querySelectorAll('[data-photo-filter]') ?? []) {
            chip.setAttribute(
                'aria-pressed',
                String(chip.getAttribute('data-photo-filter') === id)
            );
        }
        for (const cell of cells) {
            cell.hidden = id !== ALL_PHOTOS && cell.dataset.photoOwner !== id;
        }
        const links = onShow();
        const template = root?.querySelector<HTMLElement>('[data-photo-label]')?.dataset.photoLabel;
        links.forEach((link, index) => {
            if (template) link.setAttribute('aria-label', template.replace('{n}', `${index + 1}`));
        });
        const count = root?.querySelector<HTMLElement>('[data-photo-count]');
        if (count) {
            const photos = links.filter((link) => link.dataset.type !== 'video').length;
            count.textContent = `${count.dataset.photoCount} (${photos})`;
        }
    }

    let viewer: Promise<Viewer> | undefined;
    let opener: HTMLElement | undefined;
    async function open(link: HTMLAnchorElement): Promise<void> {
        viewer ??= loadLightbox().then((create) => {
            // `moreLength: 0`: on a phone a longer description is read back as text and set
            // again as HTML to shorten it, which would turn the escaped text into markup.
            const instance = create({
                elements: [],
                touchNavigation: true,
                loop: true,
                moreLength: 0
            }) as Viewer;
            instance.on('close', () => opener?.focus({ preventScroll: true }));
            return instance;
        });
        const instance = await viewer;
        const links = onShow();
        const index = links.indexOf(link);
        if (index === -1) return;
        opener = link;
        instance.setElements(links.map(toSlide));
        instance.openAt(index);
    }

    root.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return;
        const chip = event.target.closest('[data-photo-filter]');
        if (chip) {
            filter(chip.getAttribute('data-photo-filter') ?? ALL_PHOTOS);
            return;
        }
        const link = event.target.closest<HTMLAnchorElement>('a[data-photo-slide]');
        if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        // The viewer could not load: the photo itself still opens.
        open(link).catch(() => window.location.assign(link.href));
    });
}
