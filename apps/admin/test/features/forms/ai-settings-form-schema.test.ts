import { describe, expect, it } from 'vitest';
import { ALL_FEATURES } from '@/routes/_authed/ia/-components/ai-settings-features.utils';
import { aiSettingsFormSchema } from '@/routes/_authed/ia/-components/ai-settings-form-schema';

const feature = (primaryProvider: string) => ({
    enabled: true,
    primaryProvider,
    fallbackChain: [],
    model: 'gpt-6-luna',
    params: {}
});

describe('AI settings save guard message', () => {
    it('names the blocked feature on its empty control', () => {
        const values = {
            providers: {},
            features: Object.fromEntries(
                ALL_FEATURES.map((id) => [id, feature(id === 'chat' ? '' : 'openai')])
            )
        } as never;
        const schema = aiSettingsFormSchema({
            baseline: () => values,
            touched: () => new Set(),
            t: (key, params) => `${key}|${String(params?.features)}`
        });

        const result = schema.safeParse(values);

        expect(result.error?.issues).toEqual([
            expect.objectContaining({
                path: ['features', 'chat', 'primaryProvider'],
                message: 'admin-pages.ai.settings.saveBlockedMissing|Chat (alojamientos)'
            })
        ]);
    });
});
