import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { renderToString } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImageGallery } from '@/components/ImageGallery.client';

const heroImage = {
    url: 'https://res.cloudinary.com/test/image/upload/hero.jpg',
    alt: 'Hero'
};

it.each([heroImage.url, '/hero.jpg'])('preserves the desktop SSR preload for %s', (url) => {
    const gallery = (
        <ImageGallery
            variant="detail"
            locale="en"
            images={[{ ...heroImage, url }]}
        />
    );

    const legacyMarkup = renderToString(gallery);
    const optedInMarkup = renderToString(
        <ImageGallery
            {...gallery.props}
            mobileTrack
        />
    );
    const legacy = new DOMParser().parseFromString(legacyMarkup, 'text/html');
    const optedIn = new DOMParser().parseFromString(optedInMarkup, 'text/html');
    const selector = 'link[rel="preload"][as="image"]';
    const original = legacy.querySelector(selector);
    const preload = optedIn.querySelector(selector);

    expect(original).not.toBeNull();
    expect(optedIn.querySelectorAll(selector)).toHaveLength(1);
    for (const attr of ['imagesrcset', 'imagesizes', 'href', 'fetchpriority']) {
        expect(preload?.getAttribute(attr)).toBe(original?.getAttribute(attr));
    }
    const source = optedIn.querySelector('[data-count] source');
    expect(source?.getAttribute('media')).toBeTruthy();
    expect(preload?.getAttribute('media')).toBe(source?.getAttribute('media'));
    expect(optedInMarkup.indexOf('<link')).toBeLessThan(optedInMarkup.indexOf('<picture'));
});

// Opt in from a machine with Playwright Chromium installed; no app server is needed.
describe.skipIf(process.env.GALLERY_BROWSER_TEST !== '1')('SSR gallery image requests', () => {
    let browser: Awaited<ReturnType<typeof chromium.launch>>;

    beforeAll(async () => {
        browser = await chromium.launch();
    });

    afterAll(async () => {
        await browser?.close();
    });

    it.each([
        { width: 700, candidateWidth: 1000, mobile: true },
        { width: 767, candidateWidth: 1000, mobile: true },
        { width: 768, candidateWidth: 640, mobile: false },
        { width: 900, candidateWidth: 640, mobile: false }
    ])('requests only the visible hero at $width px', async ({ width, candidateWidth, mobile }) => {
        const page = await browser.newPage({
            viewport: { width, height: 800 },
            deviceScaleFactor: 1
        });
        try {
            const markup = renderToString(
                <ImageGallery
                    variant="detail"
                    locale="en"
                    images={[heroImage]}
                    mobileTrack
                />
            );
            const css = readFileSync('src/components/ImageGalleryMobileTrack.module.css', 'utf8');
            const requests: string[] = [];
            await page.route('https://gallery.test/', (route) =>
                route.fulfill({
                    contentType: 'text/html',
                    body: `<!doctype html><style>${css}</style>${markup}`
                })
            );
            await page.route('https://res.cloudinary.com/**', (route) => {
                requests.push(route.request().url());
                return route.fulfill({
                    contentType: 'image/svg+xml',
                    headers: { 'timing-allow-origin': '*' },
                    body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'
                });
            });

            await page.goto('https://gallery.test/', { waitUntil: 'networkidle' });

            const track = page.locator('.track');
            const mosaic = page.locator('[data-count]');
            expect(await track.isVisible()).toBe(mobile);
            expect(await mosaic.isVisible()).toBe(!mobile);
            const hero = (mobile ? track : mosaic).locator('img');
            expect(await hero.isVisible()).toBe(true);
            const selected = await hero.evaluate((img: HTMLImageElement) => img.currentSrc);
            expect(requests).toEqual([selected]);
            expect(selected).toMatch(new RegExp(`w_${candidateWidth}(?:[,/])`));
            expect(await hero.getAttribute('fetchpriority')).toBe('high');
            const initiators = await page.evaluate(
                (url) =>
                    performance
                        .getEntriesByName(url, 'resource')
                        .map((entry) => (entry as PerformanceResourceTiming).initiatorType),
                selected
            );
            expect(initiators).toEqual([mobile ? 'img' : 'link']);
        } finally {
            await page.close();
        }
    });
});
