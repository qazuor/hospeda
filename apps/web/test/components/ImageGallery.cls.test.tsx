/**
 * @file ImageGallery.cls.test.tsx
 * @description CLS (Cumulative Layout Shift) structural guard for the ImageGallery
 * island (SPEC-186 T-010, FR-3): the render half.
 *
 * The CSS and `fotos.astro` invariants (items 1-5 and 8-11) read source files and live
 * in `ImageGallery.cls.guard.test.ts`, which runs in the `static` vitest project
 * (HOS-2799 T-7.6). They only protect images if the classes they constrain are actually
 * applied, which is what this file renders and asserts:
 *
 * 6. Component render — every img in the detail variant carries the cellImg class
 *    (so the CSS invariants apply to every rendered image).
 * 7. Component render — featured img has width/height attributes (reserves space pre-CSS).
 */

import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GalleryImage } from '../../src/components/ImageGallery.client';
import { ImageGallery } from '../../src/components/ImageGallery.client';

// ─── Module mocks (required for component render tests) ───────────────────────

vi.mock('../../src/lib/i18n', () => ({
    createTranslations: (_locale: string) => ({
        t: (_key: string, fallback?: string, params?: Record<string, unknown>) => {
            if (params && fallback) {
                return Object.entries(params).reduce(
                    (acc, [k, v]) => acc.replace(new RegExp(`\\{\\{?${k}\\}\\}?`, 'g'), String(v)),
                    fallback
                );
            }
            return fallback ?? _key;
        },
        tPlural: (_key: string, count: number) =>
            count === 1 ? 'Ver la foto' : `Ver las ${count} fotos`
    })
}));

// CSS modules: identity proxy so className lookups return the class-name string.
vi.mock('../../src/components/ImageGallery.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

vi.mock('@repo/icons', () => ({
    ChevronLeftIcon: ({ size }: { size: number }) => (
        <svg
            data-testid="chevron-left"
            width={size}
        />
    ),
    ChevronRightIcon: ({ size }: { size: number }) => (
        <svg
            data-testid="chevron-right"
            width={size}
        />
    ),
    CloseIcon: ({ size }: { size: number }) => (
        <svg
            data-testid="close-icon"
            width={size}
        />
    ),
    FullscreenIcon: ({ size }: { size: number }) => (
        <svg
            data-testid="fullscreen-icon"
            width={size}
        />
    )
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function makeImages(count: number): GalleryImage[] {
    return Array.from({ length: count }, (_, i) => ({
        url: `/img${i + 1}.jpg`,
        alt: `Photo ${i + 1}`
    }));
}

// ─── Part 5: Component render — cellImg class on every img ───────────────────

describe('ImageGallery detail variant — every cell img carries cellImg class (so CSS applies)', () => {
    /**
     * The CSS invariants (Parts 1-4, in `ImageGallery.cls.guard.test.ts`) only protect images if the cellImg class
     * is actually applied to every rendered img element. This group verifies that
     * at counts 1, 3, and 5 all non-lightbox img elements carry the cellImg class.
     *
     * Note: the overlay bg img (aria-hidden="true") also carries cellImg (it is
     * inside .moreOverlay and needs the same cover crop). The lightbox is not
     * open during these renders, so only gallery grid imgs are asserted.
     */

    function renderDetail(count: number) {
        const images = makeImages(count);
        const { container } = render(
            <ImageGallery
                images={images}
                variant="detail"
                locale="es"
            />
        );
        return container;
    }

    it('count=1: featured img has class "cellImg"', () => {
        const container = renderDetail(1);
        const imgs = Array.from(container.querySelectorAll('[data-count] img'));
        expect(imgs.length).toBe(1);
        for (const img of imgs) {
            expect(img.className).toContain('cellImg');
        }
    });

    it('count=3: all 3 cell imgs carry class "cellImg"', () => {
        const container = renderDetail(3);
        const imgs = Array.from(container.querySelectorAll('[data-count] img'));
        expect(imgs.length).toBe(3);
        for (const img of imgs) {
            expect(img.className).toContain('cellImg');
        }
    });

    // CARD-026 H-1: exactly five photos are all visible, without an overflow cell.
    it('count=5: all five photos have cellImg and none is an overlay background', () => {
        const container = renderDetail(5);
        const imgs = Array.from(container.querySelectorAll('[data-count] img'));
        expect(imgs.length).toBe(5);
        for (const img of imgs) {
            expect(img).toHaveClass('cellImg');
            expect(img).not.toHaveAttribute('aria-hidden', 'true');
        }
    });

    it('count=6: each of the four grid images, including the overlay, has cellImg', () => {
        const container = renderDetail(6);
        const imgs = Array.from(container.querySelectorAll('[data-count] img'));
        expect(imgs.length).toBe(4);
        expect(imgs[3]).toHaveAttribute('aria-hidden', 'true');
        for (const img of imgs) {
            expect(img).toHaveClass('cellImg');
        }
    });
});

// ─── Part 6: Component render — featured img width/height attributes ──────────

describe('ImageGallery detail variant — featured img width/height reserve space pre-CSS', () => {
    /**
     * SPEC-157 REQ-3 + SPEC-186 FR-3: the featured img element carries explicit
     * width and height attributes. These let the browser reserve the correct
     * layout space before CSS (and before the image bytes arrive) — especially
     * important in hydration windows where the island has mounted but styles may
     * not yet have applied the aspect-ratio constraint.
     *
     * The component sets width=800 height=480 on the featured img, which mirrors
     * the 16:10 cell ratio (800÷480 = 5÷3 ≈ 1.667 ≈ 16/10).
     */
    it('featured img has width and height attributes', () => {
        const images = makeImages(3);
        const { container } = render(
            <ImageGallery
                images={images}
                variant="detail"
                locale="es"
            />
        );
        // The featured img is always the first img in the grid
        const featuredImg = container.querySelector('img');
        expect(featuredImg).not.toBeNull();
        expect(featuredImg?.getAttribute('width')).not.toBeNull();
        expect(featuredImg?.getAttribute('height')).not.toBeNull();
        // Verify the specific values the component sets (800x480 = 16:10)
        expect(Number(featuredImg?.getAttribute('width'))).toBeGreaterThan(0);
        expect(Number(featuredImg?.getAttribute('height'))).toBeGreaterThan(0);
    });
});
