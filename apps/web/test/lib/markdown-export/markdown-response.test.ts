/**
 * HOS-962 — the `.md` twin of every public detail page.
 *
 * The API fetch and the slug-redirect resolver are replaced; everything after
 * them (projection, rendering, status codes, robots, cache headers) is the
 * real code the six `[slug].md.ts` endpoints call.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/endpoints-slug-redirects', () => ({
    slugRedirectsApi: { resolve: resolveMock }
}));

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        getSiteUrl: () => 'https://hospeda.com.ar/',
        getNoindexHosts: () => 'staging.hospeda.com.ar'
    };
});

import {
    type MarkdownDetailFetchResult,
    serveEntityMarkdown
} from '@/lib/markdown-export/markdown-response';
import type { MarkdownEntityType } from '@/lib/markdown-export/public-fields';
import { ID, LEAK_STRINGS, PAYLOADS, SEGMENTS, TITLES } from './markdown-fixtures';

const SITE = 'https://hospeda.com.ar';
const NOW = new Date('2026-12-16T12:00:00Z');

function ok(data: unknown): () => Promise<MarkdownDetailFetchResult> {
    return async () => ({ ok: true, data });
}

function failed(status: number): () => Promise<MarkdownDetailFetchResult> {
    return async () => ({ ok: false, error: { status } });
}

function request(path: string, host = 'hospeda.com.ar'): Request {
    return new Request(`https://${host}${path}`, { headers: { host } });
}

beforeEach(() => {
    resolveMock.mockReset();
});

describe('serveEntityMarkdown — 200 for each of the six entities', () => {
    for (const entityType of Object.keys(PAYLOADS) as MarkdownEntityType[]) {
        const payload = PAYLOADS[entityType];
        const slug = String(payload.slug);
        const segment = SEGMENTS[entityType];

        it(`GET /es/${segment}/${slug}.md answers the document as text/markdown`, async () => {
            // Arrange
            const fetchDetail = vi.fn(ok(payload));

            // Act
            const response = await serveEntityMarkdown({
                entityType,
                lang: 'es',
                slug,
                request: request(`/es/${segment}/${slug}.md`),
                fetchDetail,
                now: NOW
            });
            const body = await response.text();

            // Assert
            expect(response.status).toBe(200);
            expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
            expect(fetchDetail).toHaveBeenCalledWith({ slug });
            expect(body.startsWith(`${TITLES[entityType]}\n`)).toBe(true);
            expect(body).toContain(`${SITE}/es/${segment}/${slug}/`);
            expect(body).toMatch(/\*\*Actualizado:\*\* \d{4}-\d{2}-\d{2}/);
            expect(body).toMatch(/^## .+ \{#descripcion\}$/m);
            expect(body).not.toMatch(/<[a-z][^>]*>/i);
            expect(response.headers.get('X-Robots-Tag')).toBeNull();
            expect(response.headers.get('Link')).toBe(
                `<${SITE}/es/${segment}/${slug}.md>; rel="canonical"`
            );
        });

        it(`never serves a private field of a ${entityType}`, async () => {
            // Act
            const response = await serveEntityMarkdown({
                entityType,
                lang: 'es',
                slug,
                request: request(`/es/${segment}/${slug}.md`),
                fetchDetail: ok(payload),
                now: NOW
            });
            const body = await response.text();

            // Assert
            for (const leak of [...LEAK_STRINGS, 'Organizador Secreto', 'org@example.com']) {
                expect(body, leak).not.toContain(leak);
            }
            expect(body).not.toContain('evento@example.com');
        });

        it(`tags the ${entityType} document with the entity tags, detail class`, async () => {
            // Act
            const response = await serveEntityMarkdown({
                entityType,
                lang: 'es',
                slug,
                request: request(`/es/${segment}/${slug}.md`),
                fetchDetail: ok(payload),
                now: NOW
            });

            // Assert
            expect(response.headers.get('Cache-Control')).toBe(
                'public, s-maxage=3600, stale-while-revalidate=3600'
            );
            const tags = (response.headers.get('Cache-Tag') ?? '').split(',');
            expect(tags[0]).toBe('test:all');
            expect(tags.some((tag) => tag.includes(slug))).toBe(true);
            expect(tags.some((tag) => tag.includes(ID))).toBe(true);
            expect(tags.some((tag) => tag.startsWith('test:list-'))).toBe(false);
        });
    }
});

describe('serveEntityMarkdown — content', () => {
    it('renders the accommodation sections with stable anchors and clean Markdown', async () => {
        const response = await serveEntityMarkdown({
            entityType: 'accommodation',
            lang: 'es',
            slug: 'casa-del-rio',
            request: request('/es/alojamientos/casa-del-rio.md'),
            fetchDetail: ok(PAYLOADS.accommodation),
            now: NOW
        });
        const body = await response.text();

        expect(body).toContain('Una casa **hermosa**.');
        expect(body).not.toContain('alert(1)');
        for (const anchor of [
            'descripcion',
            'ubicacion',
            'detalles',
            'servicios',
            'precios',
            'preguntas-frecuentes',
            'valoraciones'
        ]) {
            expect(body).toMatch(new RegExp(`^## .+ \\{#${anchor}\\}$`, 'm'));
        }
        expect(body).toContain(`[Colón](${SITE}/es/destinos/colon/)`);
        expect(body).toContain('### ¿Aceptan mascotas?');
    });

    it('lists the experience directions only when the payload enables them', async () => {
        const enabled = await (
            await serveEntityMarkdown({
                entityType: 'experience',
                lang: 'es',
                slug: 'paseo-en-kayak',
                request: request('/es/experiencias/paseo-en-kayak.md'),
                fetchDetail: ok(PAYLOADS.experience),
                now: NOW
            })
        ).text();
        const disabled = await (
            await serveEntityMarkdown({
                entityType: 'experience',
                lang: 'es',
                slug: 'paseo-en-kayak',
                request: request('/es/experiencias/paseo-en-kayak.md'),
                fetchDetail: ok({ ...PAYLOADS.experience, meetingPointDirectionsEnabled: false }),
                now: NOW
            })
        ).text();

        expect(enabled).toMatch(/\{#como-llegar\}/);
        expect(enabled).toContain('1. Ir al puerto');
        expect(disabled).not.toMatch(/\{#como-llegar\}/);
        expect(disabled).not.toContain('Ir al puerto');
    });

    it('renders the venue opening hours', async () => {
        const body = await (
            await serveEntityMarkdown({
                entityType: 'venue',
                lang: 'es',
                slug: 'parrilla-el-puerto',
                request: request('/es/comer-y-salir/parrilla-el-puerto.md'),
                fetchDetail: ok(PAYLOADS.venue),
                now: NOW
            })
        ).text();

        expect(body).toMatch(/\{#horarios\}/);
        expect(body).toContain('12:00–15:00');
        expect(body).toContain('**Rango de precios:** Moderado');
    });

    it('uses the post update date', async () => {
        const body = await (
            await serveEntityMarkdown({
                entityType: 'post',
                lang: 'es',
                slug: 'guia-de-termas',
                request: request('/es/publicaciones/guia-de-termas.md'),
                fetchDetail: ok(PAYLOADS.post),
                now: NOW
            })
        ).text();

        expect(body).toContain('**Actualizado:** 2026-12-01');
        expect(body).toContain('### Las mejores');
    });
});

describe('serveEntityMarkdown — translation (HOS-3081)', () => {
    it('an untranslated /pt/ document is noindex with the Spanish .md as canonical', async () => {
        const response = await serveEntityMarkdown({
            entityType: 'accommodation',
            lang: 'pt',
            slug: 'casa-del-rio',
            request: request('/pt/alojamientos/casa-del-rio.md'),
            fetchDetail: ok(PAYLOADS.accommodation),
            now: NOW
        });
        const body = await response.text();

        expect(response.status).toBe(200);
        expect(response.headers.get('X-Robots-Tag')).toBe('noindex, follow');
        expect(response.headers.get('Link')).toBe(
            `<${SITE}/es/alojamientos/casa-del-rio.md>; rel="canonical"`
        );
        expect(body).toContain(`(${SITE}/es/alojamientos/casa-del-rio.md)`);
    });

    it('a translated /en/ document is indexable and canonical to itself', async () => {
        const response = await serveEntityMarkdown({
            entityType: 'accommodation',
            lang: 'en',
            slug: 'casa-del-rio',
            request: request('/en/alojamientos/casa-del-rio.md'),
            fetchDetail: ok(PAYLOADS.accommodation),
            now: NOW
        });

        expect(response.headers.get('X-Robots-Tag')).toBeNull();
        expect(response.headers.get('Link')).toBe(
            `<${SITE}/en/alojamientos/casa-del-rio.md>; rel="canonical"`
        );
        expect(await response.text()).toMatch(/^# River House$/m);
    });

    it('the staging host is always noindex, nofollow', async () => {
        const response = await serveEntityMarkdown({
            entityType: 'post',
            lang: 'es',
            slug: 'guia-de-termas',
            request: request('/es/publicaciones/guia-de-termas.md', 'staging.hospeda.com.ar'),
            fetchDetail: ok(PAYLOADS.post),
            now: NOW
        });

        expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    });
});

describe('serveEntityMarkdown — 404 / 410 / 301', () => {
    it('answers 410 for a soft-deleted entity, never cached', async () => {
        const response = await serveEntityMarkdown({
            entityType: 'event',
            lang: 'es',
            slug: 'borrado',
            request: request('/es/eventos/borrado.md'),
            fetchDetail: failed(410)
        });

        expect(response.status).toBe(410);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(resolveMock).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown slug that was never retired', async () => {
        resolveMock.mockResolvedValue({ ok: false, error: { status: 404 } });

        const response = await serveEntityMarkdown({
            entityType: 'venue',
            lang: 'es',
            slug: 'no-existe',
            request: request('/es/comer-y-salir/no-existe.md'),
            fetchDetail: failed(404)
        });

        expect(response.status).toBe(404);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(resolveMock).toHaveBeenCalledWith({ entityType: 'venue', slug: 'no-existe' });
    });

    it('answers 301 to the current slug .md for a retired slug, same language', async () => {
        resolveMock.mockResolvedValue({
            ok: true,
            data: { currentSlug: 'casa-nueva', entityId: ID }
        });

        const response = await serveEntityMarkdown({
            entityType: 'accommodation',
            lang: 'en',
            slug: 'casa-vieja',
            request: request('/en/alojamientos/casa-vieja.md'),
            fetchDetail: failed(404)
        });

        expect(response.status).toBe(301);
        expect(response.headers.get('Location')).toBe(`${SITE}/en/alojamientos/casa-nueva.md`);
        const tags = response.headers.get('Cache-Tag') ?? '';
        expect(tags).toContain('casa-vieja');
        expect(tags).toContain(ID);
    });

    it('answers 404 for an unsupported language without calling the API', async () => {
        const fetchDetail = vi.fn(ok(PAYLOADS.post));

        const response = await serveEntityMarkdown({
            entityType: 'post',
            lang: 'fr',
            slug: 'guia-de-termas',
            request: request('/fr/publicaciones/guia-de-termas.md'),
            fetchDetail
        });

        expect(response.status).toBe(404);
        expect(fetchDetail).not.toHaveBeenCalled();
    });

    it('answers a non-cacheable 503 when the API call throws', async () => {
        const response = await serveEntityMarkdown({
            entityType: 'post',
            lang: 'es',
            slug: 'guia-de-termas',
            request: request('/es/publicaciones/guia-de-termas.md'),
            fetchDetail: async () => {
                throw new Error('down');
            }
        });

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });
});
