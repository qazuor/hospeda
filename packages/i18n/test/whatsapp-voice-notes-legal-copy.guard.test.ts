/**
 * @file whatsapp-voice-notes-legal-copy.guard.test.ts
 * @description HOS-2923 (owner decision P-4): the privacy policy must tell readers,
 * in es, en and pt, that voice notes sent to the WhatsApp assistant are transcribed
 * by OpenAI, that the audio is never stored, and that the transcript is kept
 * 30 days; and the retention list must carry the 30-day item. Modelled on
 * `email-attribution-legal-copy.guard.test.ts`.
 *
 * Locale files are imported as modules: `test/setup.ts` stubs `node:fs` reads
 * under `locales/`, so an fs-based read would inspect a stub.
 */
import { describe, expect, it } from 'vitest';

type PrivacyFile = {
    readonly sections?: {
        readonly whatsappVoiceNotes?: { readonly title?: string; readonly body?: string };
        readonly dataRetention?: { readonly items?: Readonly<Record<string, string>> };
    };
};

const MODULES = import.meta.glob<PrivacyFile>('../src/locales/*/privacy.json', {
    eager: true,
    import: 'default'
});

const LOCALES = ['es', 'en', 'pt'] as const;

/** What each locale's paragraph must state. */
const REQUIRED: Readonly<Record<(typeof LOCALES)[number], readonly RegExp[]>> = {
    es: [/WhatsApp/, /OpenAI/, /no (se )?guarda/, /30 días/],
    en: [/WhatsApp/, /OpenAI/, /never stores|never stored|not stored/, /30 days/],
    pt: [/WhatsApp/, /OpenAI/, /não armazena|não (é )?armazenad/, /30 dias/]
};

const RETENTION: Readonly<Record<(typeof LOCALES)[number], RegExp>> = {
    es: /30 días/,
    en: /30 days/,
    pt: /30 dias/
};

describe('WhatsApp voice notes legal copy (HOS-2923 P-4)', () => {
    for (const locale of LOCALES) {
        it(`${locale}/privacy.json carries the voice notes section`, () => {
            // Arrange
            const section =
                MODULES[`../src/locales/${locale}/privacy.json`]?.sections?.whatsappVoiceNotes;

            // Assert
            expect(section?.title?.length ?? 0).toBeGreaterThan(0);
            for (const pattern of REQUIRED[locale]) {
                expect(section?.body ?? '', `${locale} body must match ${pattern}`).toMatch(
                    pattern
                );
            }
        });

        it(`${locale}/privacy.json lists the 30-day transcript retention`, () => {
            // Arrange
            const item =
                MODULES[`../src/locales/${locale}/privacy.json`]?.sections?.dataRetention?.items
                    ?.whatsappTranscripts;

            // Assert
            expect(item ?? '').toMatch(RETENTION[locale]);
        });
    }
});
