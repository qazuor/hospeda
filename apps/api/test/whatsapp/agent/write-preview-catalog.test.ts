import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { CatalogReadResult } from '../../../src/mcp/tools/listing/catalog-reader';
import { MCP_TOOL_DEFINITIONS } from '../../../src/mcp/tools/registry';
import { defineTool } from '../../../src/mcp/tools/tool-definition';
import { amenityLabel, featureLabel } from '../../../src/services/ai-context/listing-labels';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import {
    buildWritePreview,
    type WritePreviewDeps
} from '../../../src/whatsapp/agent/write-preview';
import {
    REFUSED_WRITE_TOOLS,
    WRITE_PREVIEW_BUILDERS
} from '../../../src/whatsapp/agent/write-preview-builders';

/**
 * HOS-2185 (security review of T-035): amenity, feature and collection previews
 * name their members, and a write tool whose target cannot be named is refused.
 */

const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const LISTING = '22222222-3333-4444-8555-666666666666';
const USAGE = '33333333-4444-4555-8666-777777777777';
const WIFI = 'a0000000-0000-4000-8000-000000000001';
const POOL = 'a0000000-0000-4000-8000-000000000002';
const GRILL = 'a0000000-0000-4000-8000-000000000003';
const VIEW = 'b0000000-0000-4000-8000-000000000001';
const actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });

const amenitiesSchema = z
    .object({
        vertical: z.enum(['accommodation', 'venue', 'experience']),
        id: z.uuid(),
        kind: z.enum(['amenity', 'feature']),
        category: z.string(),
        add: z.array(z.uuid()).optional(),
        remove: z.array(z.uuid()).optional()
    })
    .strict();

const basicSchema = z
    .object({
        vertical: z.enum(['accommodation', 'venue', 'experience']),
        id: z.uuid(),
        description: z.string().optional(),
        amenityIds: z.array(z.uuid()).optional(),
        featureIds: z.array(z.uuid()).optional()
    })
    .strict();

function makeOneStep(name: string, schema: z.ZodObject) {
    const handler = vi.fn();
    const definition = defineTool({
        name,
        title: name,
        description: 'one-step stand-in',
        inputSchema: schema,
        isWrite: true,
        hints: { destructiveHint: false },
        handler
    });
    return { definition, handler };
}

const catalogRows = {
    amenity: [
        { id: WIFI, slug: 'wifi', category: 'KITCHEN' },
        { id: POOL, slug: 'pool', category: 'KITCHEN' },
        { id: GRILL, slug: 'grill', category: 'KITCHEN' }
    ],
    feature: [{ id: VIEW, slug: 'river_view', category: 'VIEW' }]
} as const;

const previewDeps = (): WritePreviewDeps => ({
    readListingName: async () => ({ ok: true, name: 'Cabañas del Río' }),
    readCatalog: async ({ kind }): Promise<CatalogReadResult> => ({ rows: catalogRows[kind] })
});

describe('amenity and feature previews', () => {
    it('should name the amenities to add and to remove, never only their count', async () => {
        const { definition, handler } = makeOneStep('update_listing_amenities', amenitiesSchema);

        const result = await buildWritePreview({
            definition,
            actor,
            input: {
                vertical: 'accommodation',
                id: LISTING,
                kind: 'amenity',
                category: 'KITCHEN',
                add: [WIFI, POOL],
                remove: [GRILL]
            },
            context,
            deps: previewDeps()
        });

        expect(handler).not.toHaveBeenCalled();
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const add = result.previewText.split('\n').find((line) => line.includes('Agregar')) ?? '';
        const remove = result.previewText.split('\n').find((line) => line.includes('Quitar')) ?? '';
        expect(add).toContain(amenityLabel({ slug: 'wifi', locale: 'es' }).label);
        expect(add).toContain(amenityLabel({ slug: 'pool', locale: 'es' }).label);
        expect(remove).toContain(amenityLabel({ slug: 'grill', locale: 'es' }).label);
        expect(result.previewText).not.toContain('elemento(s)');
        expect(result.previewText).not.toContain(WIFI);
    });

    it('should name features with the feature labels', async () => {
        const { definition } = makeOneStep('update_listing_amenities', amenitiesSchema);

        const result = await buildWritePreview({
            definition,
            actor,
            input: {
                vertical: 'accommodation',
                id: LISTING,
                kind: 'feature',
                category: 'VIEW',
                add: [VIEW]
            },
            context,
            deps: previewDeps()
        });

        expect(result.ok && result.previewText).toContain(
            featureLabel({ slug: 'river_view', locale: 'es' }).label
        );
    });

    it('should refuse the preview when an id is not in the catalog', async () => {
        const { definition } = makeOneStep('update_listing_amenities', amenitiesSchema);

        const result = await buildWritePreview({
            definition,
            actor,
            input: {
                vertical: 'accommodation',
                id: LISTING,
                kind: 'amenity',
                category: 'KITCHEN',
                add: ['a0000000-0000-4000-8000-0000000000ff']
            },
            context,
            deps: previewDeps()
        });

        expect(result.ok).toBe(false);
    });

    it('should refuse the preview when the catalog cannot be read', async () => {
        const { definition } = makeOneStep('update_listing_amenities', amenitiesSchema);

        const result = await buildWritePreview({
            definition,
            actor,
            input: {
                vertical: 'accommodation',
                id: LISTING,
                kind: 'amenity',
                category: 'KITCHEN',
                add: [WIFI]
            },
            context,
            deps: {
                ...previewDeps(),
                readCatalog: async () => ({
                    error: { code: ServiceErrorCode.SERVICE_UNAVAILABLE, message: 'down' }
                })
            }
        });

        expect(result.ok).toBe(false);
    });

    it('should list the members of the amenity set a basic edit replaces', async () => {
        const { definition } = makeOneStep('update_listing_basic', basicSchema);

        const result = await buildWritePreview({
            definition,
            actor,
            input: { vertical: 'accommodation', id: LISTING, amenityIds: [WIFI, POOL] },
            context,
            deps: previewDeps()
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain(amenityLabel({ slug: 'wifi', locale: 'es' }).label);
        expect(result.previewText).toContain(amenityLabel({ slug: 'pool', locale: 'es' }).label);
        expect(result.previewText).not.toContain('elemento(s)');
    });

    it('should cap a long list and say how many are left', async () => {
        const many = Array.from(
            { length: 30 },
            (_v, i) => `c0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
        );
        const { definition } = makeOneStep('update_listing_basic', basicSchema);

        const result = await buildWritePreview({
            definition,
            actor,
            input: { vertical: 'accommodation', id: LISTING, amenityIds: many },
            context,
            deps: {
                ...previewDeps(),
                readCatalog: async () => ({
                    rows: many.map((id, i) => ({ id, slug: `item_${i}`, category: 'KITCHEN' }))
                })
            }
        });

        expect(result.ok && result.previewText).toMatch(/\(\+\d+ más\)/);
    });
});

describe('write tools without a specific preview', () => {
    it('should refuse a write tool the preview does not know, without running it', async () => {
        const { definition, handler } = makeOneStep(
            'brand_new_write',
            z.object({ vertical: z.string(), id: z.uuid() }).strict()
        );

        const result = await buildWritePreview({
            definition,
            actor,
            input: { vertical: 'accommodation', id: LISTING },
            context,
            deps: previewDeps()
        });

        expect(result.ok).toBe(false);
        expect(handler).not.toHaveBeenCalled();
    });

    it('should refuse undo_benefit_rejection: its target cannot be named, so it never runs', async () => {
        const { definition, handler } = makeOneStep(
            'undo_benefit_rejection',
            z.object({ usageId: z.uuid() }).strict()
        );

        const result = await buildWritePreview({
            definition,
            actor,
            input: { usageId: USAGE },
            context
        });

        expect(result.ok).toBe(false);
        expect(handler).not.toHaveBeenCalled();
    });

    it('should give every write tool of the registry a specific preview or an explicit refusal', () => {
        const writes = MCP_TOOL_DEFINITIONS.filter((d) => d.isWrite).map((d) => d.name);

        const unclassified = writes.filter(
            (name) => !(name in WRITE_PREVIEW_BUILDERS) && !REFUSED_WRITE_TOOLS.has(name)
        );
        const both = writes.filter(
            (name) => name in WRITE_PREVIEW_BUILDERS && REFUSED_WRITE_TOOLS.has(name)
        );

        expect(writes.length).toBeGreaterThan(0);
        expect(unclassified).toEqual([]);
        expect(both).toEqual([]);
    });

    it('should not keep a preview or a refusal for a tool that is not a registry write tool', () => {
        const writes = new Set(MCP_TOOL_DEFINITIONS.filter((d) => d.isWrite).map((d) => d.name));

        const stale = [...Object.keys(WRITE_PREVIEW_BUILDERS), ...REFUSED_WRITE_TOOLS].filter(
            (name) => !writes.has(name)
        );

        expect(stale).toEqual([]);
    });
});
