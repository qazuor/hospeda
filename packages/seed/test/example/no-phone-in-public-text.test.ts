/**
 * HOS-2709: a listing's WhatsApp number is readable only by signed-in accounts, so a
 * curated example FAQ must not print a phone number in text the public API serves
 * (and JSON-LD repeats). Owner-typed free text cannot be policed in general; this
 * keeps the curated fixtures clean.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(here, '../../src/data');
const FAQ_DIRS = ['venue/faqs', 'experiences/faqs', 'experience/faqs'] as const;
const PHONE = /(\+\s?54[\s\d-]{8,}|\b\d{4}[\s-]?\d{6}\b|\b\d{2,4}[\s-]\d{3,4}[\s-]\d{4}\b)/;

describe('curated FAQ answers carry no phone number', () => {
    for (const dir of FAQ_DIRS) {
        let files: string[] = [];
        try {
            files = readdirSync(path.join(DATA, dir)).filter((file) => file.endsWith('.json'));
        } catch {
            continue;
        }
        it.each(files)(`${dir}/%s`, (file) => {
            const parsed = JSON.parse(readFileSync(path.join(DATA, dir, file), 'utf8')) as {
                faqs?: readonly { question: string; answer: string }[];
            };
            for (const faq of parsed.faqs ?? []) {
                expect(`${faq.question} ${faq.answer}`).not.toMatch(PHONE);
            }
        });
    }

    it('reads at least the venue FAQ fixtures (non-vacuity)', () => {
        expect(readdirSync(path.join(DATA, 'venue/faqs')).length).toBeGreaterThan(0);
    });
});
