/**
 * @file privacy-whatsapp-voice-notes-section.test.ts
 * @description HOS-2923 (owner decision P-4): the privacy page carries the WhatsApp
 * voice notes section and the 30-day transcript retention bullet, read from
 * `privacy.sections.*` with no inline fallback, and the policy date moves with it.
 * The copy facts per locale are guarded in
 * `packages/i18n/test/whatsapp-voice-notes-legal-copy.guard.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/legal/privacidad/index.astro'),
    'utf8'
);

describe('privacy page, WhatsApp voice notes section (HOS-2923)', () => {
    it('declares the section with its i18n key', () => {
        expect(src).toContain("{ id: 'audios-whatsapp', key: 'whatsappVoiceNotes' }");
    });

    it('lists the transcript retention among the retention bullets', () => {
        expect(src).toMatch(/key: 'dataRetention', items: \[[^\]]*'whatsappTranscripts'/);
    });

    it('shows the date of the policy update', () => {
        expect(src).toContain('lastUpdated="2026-12-09"');
    });
});
