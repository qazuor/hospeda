// @vitest-environment node
/**
 * HOS-2789 regression: React error #419 on the venue detail page.
 *
 * `LocationSection.astro` mounts `<LocationMap client:visible mode="exact">` for
 * venues, which means Astro server-renders the island. LocationMap lazy-loads a
 * Leaflet chunk that touches `window` at module evaluation, so on the server the
 * `lazy()` import rejected inside the `<Suspense>` boundary and React emitted a
 * client-render marker (`<!--$!-->`). The browser then logged "Minified React
 * error #419" while hydrating that boundary.
 *
 * Runs in a real `node` environment (no `window`) with the REAL, unmocked module
 * graph, which is the only way to reproduce the server failure.
 */
import { Writable } from 'node:stream';
import type { ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LocationMap } from '../../../src/components/maps/LocationMap.client';

interface SsrResult {
    readonly html: string;
    readonly errors: ReadonlyArray<unknown>;
}

/** Streams `vnode` the way `@astrojs/react` does and collects HTML plus any SSR error. */
async function streamToHtml({ vnode }: { readonly vnode: ReactElement }): Promise<SsrResult> {
    const errors: unknown[] = [];
    let html = '';
    await new Promise<void>((resolve) => {
        const stream = renderToPipeableStream(vnode, {
            onError(error) {
                errors.push(error);
            },
            onShellError(error) {
                errors.push(error);
                resolve();
            },
            onAllReady() {
                stream.pipe(
                    new Writable({
                        write(chunk, _encoding, callback) {
                            html += chunk.toString();
                            callback();
                        },
                        final(callback) {
                            callback();
                            resolve();
                        }
                    })
                );
            }
        });
    });
    return { html, errors };
}

const exactStrings = { attribution: 'attribution', markerLabel: 'Marker' } as const;
const approximateStrings = {
    attribution: 'attribution',
    approximateDisclaimer: 'approximate'
} as const;

describe('LocationMap server render (HOS-2789)', () => {
    it('server-renders the exact map without any SSR error', async () => {
        const { errors } = await streamToHtml({
            vnode: (
                <LocationMap
                    mode="exact"
                    lat={-32.48}
                    lng={-58.23}
                    ariaLabel="Map"
                    i18nStrings={exactStrings}
                />
            )
        });

        expect(errors).toEqual([]);
    });

    it('does not emit a client-rendered Suspense marker (the cause of React #419)', async () => {
        const { html } = await streamToHtml({
            vnode: (
                <LocationMap
                    mode="exact"
                    lat={-32.48}
                    lng={-58.23}
                    ariaLabel="Map"
                    i18nStrings={exactStrings}
                />
            )
        });

        expect(html).not.toContain('<!--$!-->');
        expect(html).not.toContain('data-msg=');
    });

    it('still ships the loading skeleton in the server HTML', async () => {
        const { html } = await streamToHtml({
            vnode: (
                <LocationMap
                    mode="exact"
                    lat={-32.48}
                    lng={-58.23}
                    ariaLabel="Map"
                    i18nStrings={exactStrings}
                />
            )
        });

        expect(html).toContain('Cargando mapa');
    });

    it('server-renders the approximate map without any SSR error', async () => {
        const { errors, html } = await streamToHtml({
            vnode: (
                <LocationMap
                    mode="approximate"
                    lat={-32.48}
                    lng={-58.23}
                    radiusMeters={500}
                    ariaLabel="Map"
                    i18nStrings={approximateStrings}
                />
            )
        });

        expect(errors).toEqual([]);
        expect(html).not.toContain('<!--$!-->');
    });
});
