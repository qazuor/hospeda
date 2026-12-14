/**
 * @file ai-settings-save-guard.utils.test.ts
 * @description Unit tests for the AI settings save guard (HOS-3018).
 */
import { describe, expect, it } from 'vitest';
import type { AiSettingsValue } from '@/features/ai-settings';
import {
    buildTouchedKey,
    validateSettingsForSave
} from '@/routes/_authed/ai/-components/ai-settings-save-guard.utils';

const cfg = (o: Record<string, unknown> = {}) => ({
    enabled: true,
    primaryProvider: 'openai',
    fallbackChain: [],
    model: 'gpt-6-luna',
    params: { reasoningEffort: 'none' },
    ...o
});
const make = (chat: Record<string, unknown> = {}): AiSettingsValue =>
    ({
        providers: {},
        features: { chat: cfg(chat), search: cfg() }
    }) as unknown as AiSettingsValue;
const featureIds = ['chat', 'search'] as const;

describe('validateSettingsForSave', () => {
    it('accepts an unchanged document', () => {
        const r = validateSettingsForSave({
            values: make(),
            baseline: make(),
            touched: new Set(),
            featureIds
        });
        expect(r).toEqual({ ok: true });
    });

    it('refuses an empty provider', () => {
        const r = validateSettingsForSave({
            values: make({ primaryProvider: '' }),
            baseline: make(),
            touched: new Set([buildTouchedKey({ featureId: 'chat', field: 'primaryProvider' })]),
            featureIds
        });
        expect(r).toEqual({ ok: false, reason: 'missing', featureIds: ['chat'] });
    });

    it('refuses an empty model', () => {
        const r = validateSettingsForSave({
            values: make({ model: '  ' }),
            baseline: make(),
            touched: new Set(),
            featureIds
        });
        expect(r).toMatchObject({ ok: false, reason: 'missing' });
    });

    it('refuses a changed value the user did not touch', () => {
        const r = validateSettingsForSave({
            values: make({ params: {} }),
            baseline: make(),
            touched: new Set(),
            featureIds
        });
        expect(r).toEqual({
            ok: false,
            reason: 'untouched-changed',
            featureId: 'chat',
            field: 'reasoningEffort'
        });
    });

    it('accepts a changed value the user did touch', () => {
        const r = validateSettingsForSave({
            values: make({ model: 'gpt-5.5' }),
            baseline: make(),
            touched: new Set([buildTouchedKey({ featureId: 'chat', field: 'model' })]),
            featureIds
        });
        expect(r).toEqual({ ok: true });
    });
});
