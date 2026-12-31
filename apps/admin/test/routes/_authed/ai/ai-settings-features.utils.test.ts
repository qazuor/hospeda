/**
 * Guard: every surface that enumerates AI features must cover the whole enum.
 *
 * HOS-400 widened `AiFeatureSchema` with `chat_venue` and `chat_experience`
 * and updated `AiFeatureId` and `FEATURE_LABELS` — but not the settings page's
 * own lists. Nothing failed: the enum is the type, and the lists were typed as
 * `AiFeatureId[]`, which a SHORT list satisfies perfectly. Types cannot express
 * "this array is exhaustive", so only an assertion can.
 *
 * What that cost (HOS-1220): `AiFeaturesMapSchema` is a FULL `z.record` over the
 * enum and `readAiSettings` parses the stored blob through it on EVERY read, so
 * the two keys nobody had configured took down the seven that were — every AI
 * feature answered 400 in staging, and production was one promotion away from
 * the same. The blob could not be repaired from the admin UI either, because
 * these are the lists that render and submit it.
 *
 * These tests are pinned to `AiFeatureSchema.options` — the enum itself, not a
 * hand-copied count — so the next member fails here instead of in production.
 */

import { AiFeatureSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { type AiSettingsValue, FEATURE_LABELS } from '@/features/ai-settings';
import {
    ALL_FEATURES,
    CHAT_DEFAULT_MAX_TOKENS,
    DEFAULT_SETTINGS,
    getMaxTokensHint,
    toFormValues
} from '../../../../src/routes/_authed/ia/-components/ai-settings-features.utils';
import {
    isPlaygroundSupportedFeature,
    PLAYGROUND_UNSUPPORTED_REASON
} from '../../../../src/routes/_authed/ia/-components/playground-features.utils';

/** The authoritative feature list: the Zod enum every schema is keyed by. */
const ENUM_FEATURES = [...AiFeatureSchema.options].sort();

describe('AI settings feature coverage', () => {
    describe('ALL_FEATURES', () => {
        it('covers exactly the AiFeature enum, with no extras and no gaps', () => {
            expect([...ALL_FEATURES].sort()).toEqual(ENUM_FEATURES);
        });

        it('includes the two per-vertical chats HOS-400 added', () => {
            expect(ALL_FEATURES).toContain('chat_venue');
            expect(ALL_FEATURES).toContain('chat_experience');
        });

        it('lists each feature once', () => {
            expect(new Set(ALL_FEATURES).size).toBe(ALL_FEATURES.length);
        });
    });

    describe('DEFAULT_SETTINGS.features', () => {
        it('carries a config for every enum member', () => {
            expect(Object.keys(DEFAULT_SETTINGS.features).sort()).toEqual(ENUM_FEATURES);
        });

        it('defaults every feature to disabled, so a default never spends money', () => {
            for (const feature of AiFeatureSchema.options) {
                expect(DEFAULT_SETTINGS.features[feature]?.enabled).toBe(false);
            }
        });

        it('gives each feature its own object, so editing one cannot mutate another', () => {
            const first = DEFAULT_SETTINGS.features.chat;
            const second = DEFAULT_SETTINGS.features.chat_venue;

            expect(first).not.toBe(second);
        });
    });

    describe('FEATURE_LABELS', () => {
        it('has a non-empty label for every enum member', () => {
            for (const feature of AiFeatureSchema.options) {
                expect(FEATURE_LABELS[feature]?.length ?? 0).toBeGreaterThan(0);
            }
        });
    });

    describe('toFormValues', () => {
        it('returns every feature key when the server sends a partial blob', () => {
            const partial = {
                providers: { stub: { enabled: true } },
                features: {
                    chat: {
                        enabled: true,
                        primaryProvider: 'openai',
                        fallbackChain: [],
                        model: 'gpt-4o-mini',
                        params: {}
                    }
                }
            };

            const result = toFormValues(partial);

            expect(Object.keys(result.features).sort()).toEqual(ENUM_FEATURES);
        });

        it('preserves the operator values it did receive', () => {
            const partial = {
                providers: { stub: { enabled: true } },
                features: {
                    chat: {
                        enabled: true,
                        primaryProvider: 'openai',
                        fallbackChain: [],
                        model: 'gpt-4o-mini',
                        params: {}
                    }
                }
            };

            const result = toFormValues(partial);

            expect(result.features.chat?.enabled).toBe(true);
            expect(result.features.chat?.primaryProvider).toBe('openai');
        });

        it('round-trips reasoning effort for the venue feature', () => {
            const settings = {
                ...DEFAULT_SETTINGS,
                features: {
                    ...DEFAULT_SETTINGS.features,
                    chat_venue: {
                        enabled: true,
                        primaryProvider: 'openai',
                        fallbackChain: [],
                        model: 'gpt-5.4-mini',
                        params: { reasoningEffort: 'low' as const }
                    }
                }
            };

            expect(toFormValues(settings).features.chat_venue?.params.reasoningEffort).toBe('low');
        });

        it('fills a feature the server omitted from the defaults', () => {
            const partial = {
                providers: { stub: { enabled: true } },
                features: {}
            };

            const result = toFormValues(partial);

            expect(result.features.chat_venue?.enabled).toBe(false);
        });

        it('carries through the top-level fields the form does not edit (HOS-2096)', () => {
            // The form submits toFormValues() output to a PUT that REPLACES the whole
            // blob, so any field dropped here is erased from the DB on the next save.
            const blob = {
                providers: { stub: { enabled: true } },
                features: DEFAULT_SETTINGS.features,
                costCeilings: { globalMonthlyMicroUsd: 5_000_000 },
                modelRates: {
                    'gpt-4o-mini': {
                        inputMicroUsdPerMillionTokens: 150_000,
                        outputMicroUsdPerMillionTokens: 600_000
                    }
                },
                moderation: { providerId: 'openai' }
            } satisfies AiSettingsValue;

            const result = toFormValues(blob);

            expect(result.costCeilings).toEqual(blob.costCeilings);
            expect(result.modelRates).toEqual(blob.modelRates);
            expect(result.moderation).toEqual(blob.moderation);
        });

        it('falls back to the full defaults when there is no blob at all', () => {
            expect(Object.keys(toFormValues(undefined).features).sort()).toEqual(ENUM_FEATURES);
        });
    });

    describe('playground feature coverage', () => {
        it('explains every feature it cannot drive', () => {
            for (const feature of AiFeatureSchema.options) {
                if (isPlaygroundSupportedFeature(feature)) {
                    continue;
                }
                expect(PLAYGROUND_UNSUPPORTED_REASON[feature]?.length ?? 0).toBeGreaterThan(0);
            }
        });
    });
});

describe('getMaxTokensHint (HOS-2095)', () => {
    it.each([
        'chat',
        'chat_venue',
        'chat_experience'
    ] as const)('shows the real chat default for %s', (featureId) => {
        const hint = getMaxTokensHint({ featureId });
        expect(hint.placeholder).toBe(String(CHAT_DEFAULT_MAX_TOKENS));
        expect(hint.placeholder).not.toBe('4096');
    });

    it('claims no default for features that ignore params and says so', () => {
        const others = ALL_FEATURES.filter((f) => !f.startsWith('chat'));
        expect(others.length).toBeGreaterThan(0);
        for (const featureId of others) {
            const hint = getMaxTokensHint({ featureId });
            expect(hint.placeholder).toBe('');
            expect(hint.helpText).toContain('Todavía no se aplica');
        }
    });
});

describe('stripClearedParams (HOS-3033)', () => {
    it('drops cleared params and keeps the rest', async () => {
        const { stripClearedParams, CLEARED_PARAM, DEFAULT_SETTINGS, ALL_FEATURES } = await import(
            '@/routes/_authed/ia/-components/ai-settings-features.utils'
        );
        const [first] = ALL_FEATURES;
        const base = DEFAULT_SETTINGS.features[first as keyof typeof DEFAULT_SETTINGS.features];
        const input = {
            ...DEFAULT_SETTINGS,
            features: {
                ...DEFAULT_SETTINGS.features,
                [first as string]: {
                    ...base,
                    params: { temperature: CLEARED_PARAM, maxTokens: 100 }
                }
            }
        } as typeof DEFAULT_SETTINGS;

        const out = stripClearedParams(input);

        const params = out.features[first as keyof typeof out.features]?.params;
        expect(params).toEqual({ maxTokens: 100 });
        expect('temperature' in (params ?? {})).toBe(false);
    });
});
