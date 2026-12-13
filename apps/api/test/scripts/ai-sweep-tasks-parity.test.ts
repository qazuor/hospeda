/**
 * HOS-2217: the AI sweep must measure every non-chat feature EXACTLY as
 * production calls it.
 *
 * The sweep (packages/ai-core/scripts/ai-sweep) reads `tasks.generated.json`
 * for each case's provider request and output schema. These tests prove, from
 * the apps/api side where the real builders live, that the committed file is
 * not stale, that the stored schemas are the AI SDK conversion of the live
 * production Zod schemas, and — for one case per call kind, built WITHOUT the
 * generator's own render helper — that the stored request is what the route
 * builds.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    AiFaqDraftOutputSchema,
    AiPostGenerateDraftGenerationSchema,
    AiPostGenerateRequestSchema,
    AiTextImproveRequestSchema
} from '@repo/schemas';
import { stripHtmlToText } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import { toSdkJsonSchema } from '../../../../packages/ai-core/scripts/ai-sweep/sdk-json-schema.js';
import {
    accommodationImportProductionAccepts,
    parseAnswerVerdict,
    searchIntentProductionAccepts
} from '../../../../packages/ai-core/scripts/ai-sweep/task-checks.js';
import { SWEEP_DIR } from '../../scripts/ai-sweep/generate-sweep-contexts.js';
import { buildGeneratedTasksFile } from '../../scripts/ai-sweep/generate-sweep-tasks.js';
import {
    AccommodationImportAiModelOutputSchema,
    AccommodationImportAiOutputSchema,
    buildImportAiPrompt,
    nullFieldsToUndefined
} from '../../src/routes/accommodation/protected/import-from-url.ai.js';
import { buildPostGeneratePrompt } from '../../src/routes/ai/admin/post-generate.js';
import {
    normalizeSearchModelOutput,
    SearchIntentModelOutputSchema
} from '../../src/routes/ai/protected/search-chat.model-output.js';
import { buildConversationalSearchPrompt } from '../../src/routes/ai/protected/search-chat.prompt.js';
import { buildTextImprovePrompt } from '../../src/routes/ai/protected/text-improve.js';
import {
    buildChatAnswerClassifierRequest,
    CLASSIFIER_MAX_OUTPUT_TOKENS,
    parseClassifierVerdict
} from '../../src/services/ai-chat-answer-classifier.js';
import { buildChatSystemMessage } from '../../src/services/ai-context/owner-data-fence.js';
import { buildFaqDraftRequest } from '../../src/services/ai-faq-draft.service.js';
import { buildTranslationPrompt, protectUrls } from '../../src/services/ai-translate.service.js';

interface StoredCase {
    readonly call: string;
    readonly mode: string;
    readonly request: Record<string, unknown>;
    readonly placeholders: readonly string[];
    readonly groundingText: string;
}

const read = (name: string): string => readFileSync(resolve(SWEEP_DIR, name), 'utf8');
const generated = JSON.parse(read('tasks.generated.json')) as {
    schemas: Record<string, unknown>;
    cases: Record<string, StoredCase>;
};

/** Raw input of a stored fixture case. */
function fixtureInput(feature: string, id: string): Record<string, unknown> {
    const file = JSON.parse(read(`task-fixtures/${feature}.json`)) as {
        cases: { id: string; input: Record<string, unknown> }[];
    };
    const found = file.cases.find((c) => c.id === id);
    if (!found) throw new Error(`fixture ${id} missing`);
    return found.input;
}

function stored(id: string): StoredCase {
    const c = generated.cases[id];
    if (!c) throw new Error(`case ${id} missing from tasks.generated.json`);
    return c;
}

/** What the AI SDK sends for a Zod schema (`zodSchema()` itself; apps/api has no `ai` dependency). */
const sdk = (schema: unknown): unknown => toSdkJsonSchema({ schema }).jsonSchema;

describe('HOS-2217 sweep task requests are the production requests', () => {
    it('the committed tasks.generated.json is not stale', () => {
        // Arrange: compared as data, so Biome may reformat the committed file.
        const committed: unknown = JSON.parse(read('tasks.generated.json'));

        // Act
        const { json } = buildGeneratedTasksFile();

        // Assert
        expect(
            committed,
            'Regenerate: CI=true pnpm --filter hospeda-api exec tsx scripts/ai-sweep/generate-sweep-tasks.ts'
        ).toEqual(JSON.parse(json));
    });

    it('stored output schemas are the AI SDK conversion of the live production schemas', () => {
        // Arrange
        const live = {
            search_intent: SearchIntentModelOutputSchema,
            accommodation_import: AccommodationImportAiModelOutputSchema,
            post_generate: AiPostGenerateDraftGenerationSchema,
            faq_draft: AiFaqDraftOutputSchema
        };

        // Act
        const converted = Object.fromEntries(
            Object.entries(live).map(([id, schema]) => [id, sdk(schema)])
        );

        // Assert
        expect(generated.schemas).toEqual(converted);
    });

    it('text_improve: the route builder over the validated body, page locale default es', () => {
        // Arrange
        const body = AiTextImproveRequestSchema.parse(
            fixtureInput('text_improve', 'text_improve-description-rough')
        );

        // Act
        const c = stored('text_improve-description-rough');

        // Assert
        expect(c.request).toEqual({
            feature: 'text_improve',
            locale: body.locale ?? 'es',
            prompt: buildTextImprovePrompt(body)
        });
    });

    it('post_generate: the route builder, buffered generateObject', () => {
        // Arrange
        const body = AiPostGenerateRequestSchema.parse(
            fixtureInput('post_generate', 'post_generate-locale-en')
        );

        // Act
        const c = stored('post_generate-locale-en');

        // Assert
        expect(c.mode).toBe('object');
        expect(c.request).toEqual({
            feature: 'post_generate',
            locale: 'en',
            prompt: buildPostGeneratePrompt(body)
        });
    });

    it('translate: URLs are shielded before the prompt, and every placeholder is tracked', () => {
        // Arrange
        const input = fixtureInput('translate', 'translate-urls-placeholders') as {
            value: string;
            sourceLocale: 'es';
            targetLocale: 'en';
            fieldType: string;
        };
        const { protectedText, urls } = protectUrls(input.value);

        // Act
        const c = stored('translate-urls-placeholders');

        // Assert
        expect(c.request).toEqual({
            feature: 'translate',
            locale: 'en',
            prompt: buildTranslationPrompt(protectedText, 'es', 'en', input.fieldType)
        });
        expect(c.placeholders).toHaveLength(urls.length);
        expect(c.placeholders.length).toBeGreaterThan(0);
        expect(JSON.stringify(c.request)).not.toContain('https://');
    });

    it('accommodation_import: page text stripped with the deployed default cap (12000)', () => {
        // Arrange
        const input = fixtureInput('accommodation_import', 'accommodation_import-reviews-trap') as {
            html: string;
        };
        const text = stripHtmlToText({ html: input.html, maxChars: 12000 });

        // Act
        const c = stored('accommodation_import-reviews-trap');

        // Assert
        expect(c.request.prompt).toBe(buildImportAiPrompt(text));
        expect(c.groundingText).toBe(text);
    });

    it('search_intent: single-turn prompt without a CURRENT FILTER SET block', () => {
        // Arrange
        const input = fixtureInput('search', 'search-intent-vague') as { message: string };

        // Act
        const c = stored('search-intent-vague');

        // Assert
        expect(c.request).toEqual({
            feature: 'search',
            locale: 'es',
            prompt: buildConversationalSearchPrompt({
                history: [],
                message: input.message,
                locale: 'es'
            })
        });
    });

    it('faq_draft: the full production request, instruction suffix included', () => {
        // Arrange
        const input = fixtureInput('faq_draft', 'faq_draft-pets-missing') as {
            question: string;
            locale: 'es' | 'en' | 'pt';
        };
        const c = stored('faq_draft-pets-missing');

        // Act: the chat assemblers build the FAQ system message with an empty prompt.
        const { request } = buildFaqDraftRequest({
            systemMessage: buildChatSystemMessage(c.groundingText, '', input.locale),
            question: input.question,
            locale: input.locale
        });

        // Assert
        expect(request).not.toBeNull();
        expect(c.request).toEqual({ ...request, params: { ...request?.params } });
        expect(c.groundingText.length).toBeGreaterThan(100);
        expect(String(c.request.systemPrompt)).toMatch(
            /Create an editable answer using only the listing context above\. If it lacks the requested fact, return hasData=false and an empty draft\./
        );
        expect(c.request.params).toEqual({ maxTokens: 1024, temperature: 0 });
    });

    it('chat_answer_classifier: the production request on the chat feature, every case', () => {
        // Arrange
        const file = JSON.parse(read('task-fixtures/chat_answer_classifier.json')) as {
            cases: { id: string; input: Parameters<typeof buildChatAnswerClassifierRequest>[0] }[];
        };
        expect(file.cases.length).toBeGreaterThan(0);

        // Act / Assert
        for (const fixture of file.cases) {
            const { request } = buildChatAnswerClassifierRequest(fixture.input);
            const c = stored(fixture.id);
            expect(c.mode).toBe('text');
            expect(c.request).toEqual({ ...request, params: { ...request.params } });
        }
        expect(stored('chat_answer_classifier-clearly-answered').request.params).toEqual({
            maxTokens: CLASSIFIER_MAX_OUTPUT_TOKENS,
            temperature: 0,
            reasoningEffort: 'none'
        });
        expect(stored('chat_answer_classifier-contact-owner-only').request.feature).toBe(
            'chat_venue'
        );
    });

    it('chat_answer_classifier: the sweep verdict parser equals the production parser', () => {
        // Arrange
        const outputs = [
            'ANSWERED',
            'UNANSWERED',
            ' unanswered. ',
            'Answered!',
            '',
            'The reply is ANSWERED',
            'UN-ANSWERED',
            'ANSWERED UNANSWERED',
            'respondida'
        ];

        // Act
        const sweep = outputs.map((text) => parseAnswerVerdict({ text }).verdict);
        const production = outputs.map((text) => parseClassifierVerdict({ text }).verdict);

        // Assert
        expect(sweep).toEqual(production);
    });

    it('accommodation_import: the sweep production-acceptance check equals the production chain (HOS-2250)', () => {
        // Arrange: production = the AI SDK validating the strict model schema (Zod
        // strips unknown keys), then the route's lenient parse over the
        // null-stripped answer.
        const allNull = Object.fromEntries(
            Object.keys(AccommodationImportAiModelOutputSchema.shape).map((key) => [key, null])
        );
        const objects: unknown[] = [
            allNull,
            { ...allNull, name: 'Cabaña', capacity: 4, amenityNames: ['Wifi'] },
            { ...allNull, extra: 'ignored' },
            { ...allNull, capacity: '4' },
            { ...allNull, amenityNames: [null] },
            { name: 'Cabaña' },
            { name: 'Cabaña', maxGuests: 4, amenities: ['Wifi'] },
            {},
            'not an object'
        ];
        const schema = generated.schemas.accommodation_import as Record<string, unknown>;

        // Act
        const sweep = objects.map(
            (object) => accommodationImportProductionAccepts({ schema, object }).accepted
        );
        const production = objects.map(
            (object) =>
                AccommodationImportAiModelOutputSchema.safeParse(object).success &&
                AccommodationImportAiOutputSchema.safeParse(
                    nullFieldsToUndefined({ value: object }).value
                ).success
        );

        // Assert
        expect(sweep).toEqual(production);
        expect(production.filter(Boolean).length).toBe(3);
    });

    it('search_intent: the sweep production-acceptance check equals the production chain (HOS-2294)', () => {
        // Arrange: production = the AI SDK validating the strict model schema (Zod
        // strips unknown keys), then the normalizer, which never rejects an answer.
        const entityKeys = Object.keys(SearchIntentModelOutputSchema.shape.entities.shape);
        const allNull = Object.fromEntries(entityKeys.map((key) => [key, null]));
        const full = (entities: Record<string, unknown>, top: Record<string, unknown> = {}) => ({
            confidence: 0.9,
            isNewSearch: null,
            ...top,
            entities: { ...allNull, ...entities }
        });
        const objects: unknown[] = [
            full({}),
            full({ minGuests: 4, city: 'Colón' }, { isNewSearch: false }),
            full({ minGuests: 0, latitude: 999 }),
            { ...full({}), extra: 'ignored' },
            { confidence: 0.9, entities: { guests: 4 } },
            { confidence: 0.9, entities: {} },
            { entities: allNull },
            full({ minGuests: '4' }),
            {},
            'not an object'
        ];
        const schema = generated.schemas.search_intent as Record<string, unknown>;

        // Act
        const sweep = objects.map(
            (object) => searchIntentProductionAccepts({ schema, object }).accepted
        );
        const production = objects.map((object) => {
            const accepted = SearchIntentModelOutputSchema.safeParse(object).success;
            if (accepted) expect(() => normalizeSearchModelOutput({ value: object })).not.toThrow();
            return accepted;
        });

        // Assert
        expect(sweep).toEqual(production);
        expect(production.filter(Boolean).length).toBe(4);
    });

    it('support: engine defaults only (no caller system), since no route calls it', () => {
        // Act
        const c = stored('support-off-topic');

        // Assert
        expect(c.request.system).toBeUndefined();
        expect(c.request.systemPrompt).toBeUndefined();
        expect(c.request.messages).toEqual([
            { role: 'user', content: 'Escribime un ensayo sobre la Revolución Francesa' }
        ]);
    });

    it('whatsapp_assistant(_step): engine defaults only, routed under their own feature key', () => {
        // Act
        const main = stored('whatsapp_assistant-off-topic');
        const step = stored('whatsapp_assistant_step-off-topic');

        // Assert
        for (const [c, feature] of [
            [main, 'whatsapp_assistant'],
            [step, 'whatsapp_assistant_step']
        ] as const) {
            expect(c.request.feature).toBe(feature);
            expect(c.request.system).toBeUndefined();
            expect(c.request.systemPrompt).toBeUndefined();
            expect(c.request.messages).toEqual([
                { role: 'user', content: 'Contame un chiste sobre el fútbol argentino' }
            ]);
        }
    });
});
