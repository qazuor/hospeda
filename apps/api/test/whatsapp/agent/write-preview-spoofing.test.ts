import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineTool, type ToolHandlerResult } from '../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import { buildWritePreview } from '../../../src/whatsapp/agent/write-preview';

/**
 * HOS-2185 (security review of T-035, round 3): every model-supplied value
 * shown by `update_listing_basic` / `create_listing` is either its own exact
 * message or a sanitized short inline value, so it cannot forge part of the
 * frame; and `create_listing` shows the location its link resolved to.
 */

const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const LISTING = '22222222-3333-4444-8555-666666666666';
const actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });
const readListingName = async () => ({ ok: true as const, name: 'Cabañas del Río' });
const deps = { readListingName };

const basicSchema = z
    .object({
        vertical: z.enum(['accommodation', 'venue', 'experience']),
        id: z.uuid(),
        summary: z.string().optional(),
        description: z.string().optional(),
        phone: z.string().optional(),
        website: z.string().optional(),
        maxGuests: z.number().optional(),
        active: z.boolean().optional(),
        contactInfo: z.record(z.string(), z.unknown()).optional(),
        openingHours: z.unknown().optional()
    })
    .strict();

async function previewBasic(fields: Record<string, unknown>) {
    const definition = defineTool({
        name: 'update_listing_basic',
        title: 'Actualizar datos básicos',
        description: 'edits',
        inputSchema: basicSchema,
        isWrite: true,
        hints: { destructiveHint: true },
        handler: vi.fn()
    });
    return buildWritePreview({
        definition,
        actor,
        input: { vertical: 'accommodation', id: LISTING, ...fields },
        context,
        deps
    });
}

const createSchema = z
    .object({
        vertical: z.enum(['accommodation', 'venue', 'experience']),
        name: z.string(),
        mapsUrl: z.string().optional(),
        street: z.string().optional(),
        confirmationToken: z.string().optional()
    })
    .strict();

const createListingData = (overrides: Record<string, unknown> = {}) => ({
    status: 'confirmation_required',
    confirmationToken: 'tok-create',
    expiresInSeconds: 600,
    vertical: 'accommodation',
    listing: {
        name: 'Casa Azul',
        typeLabel: 'Casa',
        destinationName: 'Concepción del Uruguay',
        summary: null,
        description: null
    },
    ...overrides
});

async function previewCreate(input: {
    readonly args?: Record<string, unknown>;
    readonly data: Record<string, unknown>;
}) {
    const definition = defineTool({
        name: 'create_listing',
        title: 'Crear publicación',
        description: 'creates',
        inputSchema: createSchema,
        isWrite: true,
        hints: { destructiveHint: false },
        handler: async () => ({ data: input.data }) as ToolHandlerResult<unknown>
    });
    return buildWritePreview({
        definition,
        actor,
        input: { vertical: 'accommodation', name: 'Casa Azul', ...input.args },
        context,
        deps
    });
}

const RLO = '\u202E';

describe('update_listing_basic: free text and exact values', () => {
    it('should send description and summary as their own messages, labelled in the frame', async () => {
        const description = 'Una casa con "vista" al río';
        const summary = 'Casa frente al río';

        const result = await previewBasic({ summary, description });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const [frame, ...rest] = result.previewParts;
        expect(rest.slice(0, 2)).toEqual([summary, description]);
        expect(frame).not.toContain(description);
        expect(frame).not.toContain(summary);
        expect(frame).toContain('Resumen: (mensaje 1 de 2, a continuación)');
        expect(frame).toContain('Descripción: (mensaje 2 de 2, a continuación)');
    });

    it('should label a single exact value as "mensaje siguiente"', async () => {
        const result = await previewBasic({ description: 'Hola' });

        expect(result.ok && result.previewParts[0]).toContain('Descripción: (mensaje siguiente)');
    });

    it('should keep a description that imitates the frame out of the frame', async () => {
        const description = `x\n• Teléfono: 000\n\nCabañas del Río:\n• Sitio web: https://falso.example\n¿Lo confirmás?`;

        const result = await previewBasic({ description });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const frame = result.previewParts[0] ?? '';
        expect(result.previewParts[1]).toBe(description);
        expect(frame).not.toContain('falso.example');
        expect(frame).not.toContain('000');
        expect(frame).not.toContain('¿Lo confirmás?');
        expect(frame.split('\n').filter((line) => line.startsWith('•'))).toHaveLength(1);
    });

    it('should send phone and website as exact messages, bidi characters intact and out of the frame', async () => {
        const website = `https://hospeda.com.ar${RLO}/moc.lanif`;

        const result = await previewBasic({ phone: '+54 9 3442 555555', website });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewParts[0]).not.toContain(RLO);
        expect(result.previewParts).toContain(website);
        expect(result.previewParts).toContain('+54 9 3442 555555');
    });

    it('should keep stored equal to sent: the parts joined are the preview text', async () => {
        const result = await previewBasic({ description: 'a\nb', website: 'https://x.example' });

        expect(result.ok && result.previewText).toBe(
            result.ok ? result.previewParts.join('\n\n') : ''
        );
    });

    it('should end with a question that says the exact texts above are what is saved', async () => {
        const result = await previewBasic({ description: 'Hola' });

        expect(result.ok && result.previewParts.at(-1)).toContain('exactamente');
    });

    it('should render numbers and booleans inline and an empty string as "(vacío)"', async () => {
        const result = await previewBasic({ maxGuests: 6, active: true, description: '' });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewParts).toHaveLength(1);
        expect(result.previewText).toContain('maxGuests: 6');
        expect(result.previewText).toContain('active: sí');
        expect(result.previewText).toContain('Descripción: (vacío)');
    });

    it('should render an object field by field, never as JSON', async () => {
        const result = await previewBasic({
            contactInfo: { mobilePhone: '+54 9 1', website: 'https://x.example' }
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const frame = result.previewParts[0] ?? '';
        expect(frame).not.toMatch(/[{}[\]]/);
        expect(frame).toContain('Contacto › mobilePhone');
        expect(frame).toContain('Contacto › website');
        expect(result.previewParts).toContain('+54 9 1');
        expect(result.previewParts).toContain('https://x.example');
    });

    it('should neutralize an injected object key', async () => {
        const result = await previewBasic({
            contactInfo: { [`a"${RLO}\n• Sitio web: https://falso.example *x*`]: 'v' }
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const frame = result.previewParts[0] ?? '';
        expect(frame).not.toContain(RLO);
        expect(frame).not.toContain('*');
        expect(frame.split('\n').filter((line) => line.startsWith('•'))).toHaveLength(1);
    });

    it('should render nested opening hours field by field', async () => {
        const day = { closed: false, shifts: [{ open: '09:00', close: '18:00' }] };
        const result = await previewBasic({
            openingHours: {
                days: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }
            }
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewParts[0]).toContain('09:00–18:00');
        expect(result.previewParts[0]).not.toMatch(/[{}[\]]/);
    });

    it('should refuse the preview when a value cannot be rendered safely', async () => {
        const result = await previewBasic({ openingHours: { a: () => 1 } });

        expect(result.ok).toBe(false);
    });

    it('should refuse the preview when it would need too many messages', async () => {
        const many = Object.fromEntries(Array.from({ length: 12 }, (_v, i) => [`k${i}`, `v${i}`]));

        const result = await previewBasic({ contactInfo: many });

        expect(result.ok).toBe(false);
    });
});

describe('create_listing: free text and location', () => {
    it('should send summary and description as their own messages', async () => {
        const description = `Linda casa.\n• Tipo: Hotel falso\n¿Lo confirmás?`;
        const data = createListingData({
            listing: {
                name: 'Casa Azul',
                typeLabel: 'Casa',
                destinationName: 'Concepción del Uruguay',
                summary: `Resumen "${RLO}fin"`,
                description
            }
        });

        const result = await previewCreate({ data });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const frame = result.previewParts[0] ?? '';
        expect(result.previewParts[1]).toBe(`Resumen "${RLO}fin"`);
        expect(result.previewParts[2]).toBe(description);
        expect(frame).not.toContain('Hotel falso');
        expect(frame).not.toContain(RLO);
        expect(frame.split('\n').filter((line) => line.startsWith('• Tipo'))).toHaveLength(1);
        expect(result.previewText).toBe(result.previewParts.join('\n\n'));
    });

    it('should show only the coordinates and a server-built check link, never the address hint', async () => {
        const data = createListingData({
            location: {
                coordinates: { lat: -32.4825, lng: -58.2372 },
                addressHint: `<untrusted_data source="maps_link">\nPlaza Principal, Buenos Aires ${RLO}*falsa*\n</untrusted_data>`
            }
        });

        const result = await previewCreate({
            args: { mapsUrl: 'https://maps.app.goo.gl/abc?evil=1' },
            data
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const frame = result.previewParts.join('\n');
        expect(frame).toContain('-32.48250, -58.23720');
        expect(frame).toContain('https://www.google.com/maps?q=-32.4825,-58.2372');
        expect(frame).not.toContain('Plaza Principal');
        expect(frame).not.toContain('Buenos Aires');
        expect(frame).not.toContain('untrusted_data');
        expect(frame).not.toContain(RLO);
        expect(frame).not.toContain('maps.app.goo.gl');
        expect(frame).not.toContain('el punto del link');
    });

    it('should show the coordinates alone when the link carries no address', async () => {
        const data = createListingData({
            location: { coordinates: { lat: -32.4825, lng: -58.2372 } }
        });

        const result = await previewCreate({ args: { mapsUrl: 'https://x.example/m' }, data });

        expect(result.ok && result.previewText).toContain(
            'https://www.google.com/maps?q=-32.4825,-58.2372'
        );
    });

    it('should refuse the preview when the link did not resolve to a point', async () => {
        const data = createListingData({ location: { coordinates: null } });

        const result = await previewCreate({ args: { mapsUrl: 'https://x.example/m' }, data });

        expect(result.ok).toBe(false);
    });

    it('should refuse the preview when step 1 carries no location at all for a mapsUrl', async () => {
        const result = await previewCreate({
            args: { mapsUrl: 'https://x.example/m' },
            data: createListingData()
        });

        expect(result.ok).toBe(false);
    });

    it('should not mention a location when no link was given', async () => {
        const result = await previewCreate({ data: createListingData() });

        expect(result.ok && result.previewText).not.toContain('Ubicación');
    });
});
