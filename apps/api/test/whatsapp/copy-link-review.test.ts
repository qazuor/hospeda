/**
 * Copy of the link review flow (HOS-2939 spec 6.1, 6.6, 11, AC-4, AC-22).
 *
 * The bot texts of this flow are fixed: no interpolation of any account data
 * can sneak in. The rejected notice takes ONLY the contact URL.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    buildLinkReviewRejectedNotice,
    LINK_REVIEW_BUTTON_ID,
    WHATSAPP_COPY
} from '../../src/whatsapp/copy';

const LINK_REVIEW_KEYS = [
    'linkPhoneConflict',
    'linkUserConflict',
    'linkReviewButtonTitle',
    'linkReviewAck',
    'linkReviewNumberFree',
    'linkReviewApproved'
] as const;

describe('link review copy (HOS-2939)', () => {
    it('keeps the button title within the 20-character Meta limit', () => {
        expect(WHATSAPP_COPY.linkReviewButtonTitle.length).toBeLessThanOrEqual(20);
        expect(WHATSAPP_COPY.linkReviewButtonTitle).toBe('Pedir revisión');
    });

    it('uses a data-free button payload', () => {
        expect(LINK_REVIEW_BUTTON_ID).toBe('wa_link_review:request');
    });

    it('splits the phone conflict from the account conflict (G-1)', () => {
        expect(WHATSAPP_COPY.linkPhoneConflict).not.toBe(WHATSAPP_COPY.linkUserConflict);
        expect(WHATSAPP_COPY.linkPhoneConflict).toContain('otra cuenta');
        expect(WHATSAPP_COPY.linkUserConflict).toContain('Tu cuenta ya tiene un número vinculado');
        expect(WHATSAPP_COPY).not.toHaveProperty('linkConflict');
    });

    it('declares the flow texts as plain literals, never template strings (AC-4)', () => {
        const source = readFileSync(resolve(__dirname, '../../src/whatsapp/copy.ts'), 'utf8');
        for (const key of LINK_REVIEW_KEYS) {
            const match = new RegExp(`\\n\\s+${key}:\\s*\\n?\\s*(['\`"])`).exec(source);
            expect(match?.[1], `${key} must be a quoted literal`).toBe("'");
        }
    });

    it('builds the rejected notice from the contact URL alone, with no reason (AC-22)', () => {
        const text = buildLinkReviewRejectedNotice({
            contactUrl: 'https://hospeda.test/es/contacto/'
        });
        expect(text).toContain('https://hospeda.test/es/contacto/');
        expect(text).toContain('no pudimos liberar este número');
        expect(buildLinkReviewRejectedNotice.length).toBe(1);
    });
});
