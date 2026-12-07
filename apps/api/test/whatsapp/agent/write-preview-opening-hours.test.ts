import { OpeningHoursSchema, PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineTool } from '../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import {
    buildWritePreview,
    type WritePreviewDeps
} from '../../../src/whatsapp/agent/write-preview';

/**
 * HOS-2897: an opening-hours edit through the WhatsApp assistant always failed
 * because the generic value walker refused the nested week shape. The preview
 * must name the change in Spanish, and the stored input must stay untouched.
 */

const LISTING = '22222222-3333-4444-8555-666666666666';
const actor = {
    id: '8d0e1f0c-1111-4222-8333-944455556666',
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });
const deps: WritePreviewDeps = {
    readListingName: async () => ({ ok: true, name: 'Bodega del Río' })
};

type Day = { closed: boolean; shifts: Array<{ open: string; close: string }> };
const open = (o: string, c: string): Day => ({ closed: false, shifts: [{ open: o, close: c }] });
const closed: Day = { closed: true, shifts: [] };

function week(overrides: Partial<Record<string, Day>> = {}) {
    return {
        timezone: 'America/Argentina/Buenos_Aires',
        days: {
            mon: open('09:00', '18:00'),
            tue: open('09:00', '18:00'),
            wed: open('09:00', '18:00'),
            thu: open('09:00', '18:00'),
            fri: open('09:00', '18:00'),
            sat: open('10:00', '14:00'),
            sun: closed,
            ...overrides
        }
    };
}

function preview(openingHours: unknown) {
    const handler = vi.fn();
    const definition = defineTool({
        name: 'update_listing_basic',
        title: 'Actualizar datos básicos',
        description: 'edits',
        inputSchema: z
            .object({
                vertical: z.enum(['accommodation', 'venue', 'experience']),
                id: z.uuid(),
                openingHours: OpeningHoursSchema.nullable().optional()
            })
            .strict(),
        isWrite: true,
        hints: { destructiveHint: true },
        handler
    });
    return buildWritePreview({
        definition,
        actor,
        input: { vertical: 'venue', id: LISTING, openingHours },
        context,
        deps
    }).then((result) => ({ result, handler }));
}

describe('opening hours preview', () => {
    it('should name an added day with its hours', async () => {
        const { result, handler } = await preview(week({ sun: open('20:00', '23:59') }));

        expect(handler).not.toHaveBeenCalled();
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Horarios › domingo: 20:00–23:59');
        expect(result.previewText).toContain('Horarios › sábado: 10:00–14:00');
    });

    it('should name a closed day as closed', async () => {
        const { result } = await preview(week({ mon: closed }));

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Horarios › lunes: cerrado');
    });

    it('should name several shifts of one day', async () => {
        const { result } = await preview(
            week({
                fri: {
                    closed: false,
                    shifts: [
                        { open: '09:00', close: '13:00' },
                        { open: '17:00', close: '21:00' }
                    ]
                }
            })
        );

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Horarios › viernes: 09:00–13:00 y 17:00–21:00');
    });

    it('should refuse a block that is not valid opening hours', async () => {
        const { result } = await preview({ days: { mon: 'todo el día' } });

        expect(result.ok).toBe(false);
    });

    it('should show a safe timezone in the preview', async () => {
        const { result } = await preview({ ...week(), timezone: 'America/Argentina/Cordoba' });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Horarios › zona horaria: America/Argentina/Cordoba');
    });

    it('should refuse the preview when the timezone is not a safe identifier', async () => {
        const { result, handler } = await preview({
            ...week(),
            timezone: 'UTC\n• Precio: gratis ¿Lo confirmás?'
        });

        expect(result.ok).toBe(false);
        expect(handler).not.toHaveBeenCalled();
    });

    it('should refuse a closed day that still carries shifts', async () => {
        const { result } = await preview(
            week({ mon: { closed: true, shifts: [{ open: '09:00', close: '18:00' }] } })
        );

        expect(result.ok).toBe(false);
    });
});
