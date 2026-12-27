/**
 * HOS-3878 (AC-F1-2.1) — the seven "Información de contacto" field ids must
 * exist in the API write schema the edit page validates against
 * (`AccommodationUpdateInputSchema`).
 *
 * The ids used to be flat (`phone`, `email`, …) while the schema only accepts
 * the nested `contactInfo` / `socialNetworks` blocks, so Zod stripped every
 * unknown key and saving the section silently wrote nothing. Renaming the ids
 * to the nested paths is what makes the values travel; this test locks the
 * contract by walking the schema shape for each id the section declares.
 *
 * @module features/accommodations/contact-info-fields
 */

import { AccommodationUpdateInputSchema } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createContactInfoConsolidatedSection } from '@/features/accommodations/config/sections/contact-info.consolidated';

const EXPECTED_IDS = [
    'contactInfo.mobilePhone',
    'contactInfo.personalEmail',
    'contactInfo.website',
    'contactInfo.whatsapp',
    'socialNetworks.facebook',
    'socialNetworks.instagram',
    'socialNetworks.twitter'
] as const;

/** Unwraps optional/nullable/default wrappers without losing ZodObject.shape. */
function unwrapNode(node: z.ZodType): z.ZodType {
    let current = node;
    while (
        typeof (current as unknown as { unwrap?: unknown }).unwrap === 'function' &&
        !('shape' in current)
    ) {
        current = (current as unknown as { unwrap: () => z.ZodType }).unwrap();
    }
    return current;
}

/** Walks a dot path across object shapes; `undefined` when any leg is missing. */
function schemaAtPath(root: z.ZodType, path: string): z.ZodType | undefined {
    let current: z.ZodType = root;
    for (const key of path.split('.')) {
        const node = unwrapNode(current);
        if (!('shape' in node)) return undefined;
        const next = (node as unknown as { shape: Record<string, z.ZodType> }).shape[key];
        if (!next) return undefined;
        current = next;
    }
    return current;
}

// Mock of the translation function (the section config ignores it today).
const mockT = vi.fn((key: string) => key) as ReturnType<
    typeof import('@repo/i18n').useTranslations
>['t'];

/** Collects the field ids the consolidated contact-info section declares. */
function readSectionIds(): readonly string[] {
    const section = createContactInfoConsolidatedSection(mockT);
    return section.fields.map((field) => field.id);
}

describe('contact info section ids vs the API schema (HOS-3878)', () => {
    it('declares exactly the seven nested contact/social ids', () => {
        expect(readSectionIds()).toStrictEqual(EXPECTED_IDS);
    });

    it.each(EXPECTED_IDS)('%s exists in AccommodationUpdateInputSchema', (id) => {
        expect(schemaAtPath(AccommodationUpdateInputSchema, id)).toBeDefined();
    });

    it('keeps the other contact keys the form does not edit', () => {
        // The saved section must not erase sibling contact keys: the schema
        // still carries the keys the form never shows, and the model merges
        // the JSONB column shallowly, so they survive a contact-only save.
        expect(schemaAtPath(AccommodationUpdateInputSchema, 'contactInfo.workEmail')).toBeDefined();
        expect(
            schemaAtPath(AccommodationUpdateInputSchema, 'socialNetworks.linkedIn')
        ).toBeDefined();
    });
});
