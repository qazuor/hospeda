import { describe, expect, it } from 'vitest';
import {
    CreateNewsletterScheduleRequestSchema,
    CreateNewsletterScheduleSchema,
    CreateNewsletterScheduleVersionRequestSchema,
    createNewsletterScheduleVersionSchema,
    NewsletterScheduleAdminSearchSchema,
    NewsletterScheduleVersionSchema,
    RecurrenceSchema
} from '../../../src/entities/newsletter/index.js';
import { NewsletterScheduleFrequencyEnum } from '../../../src/enums/index.js';

const block = {
    blockKey: 'k-aaaa1111',
    entityType: 'ACCOMMODATION',
    source: 'newest',
    count: 2,
    minItems: 1,
    params: {},
    ifBelowMin: 'hide_block',
    excludeRecentEditions: 0,
    fillWithRepeats: false
};
const other = { ...block, blockKey: 'k-bbbb2222' };
const nodes = [other, block].map((config) => ({
    type: 'dynamicBlock',
    attrs: { blockKey: config.blockKey, config: JSON.stringify(config) }
}));
const body = {
    locale: 'es',
    subject: 'Weekly news',
    publicName: 'Weekly',
    bodyJson: { type: 'doc', content: nodes }
};
const version = {
    sendMode: 'auto',
    contentType: 'offers',
    enabledLocales: ['es', 'pt'],
    blocks: [block, other],
    bodies: [body]
};
const recurrence = { frequency: 'weekly', timeOfDayMinutes: 540, weekday: 1 };
const input = { name: 'Weekly news', recurrence, version };

describe('newsletter schedule creation and versioning', () => {
    it('allows an omitted create send mode without supplying a schema default', () => {
        const { sendMode: _sendMode, ...versionWithoutMode } = version;

        const parsed = CreateNewsletterScheduleRequestSchema.parse({
            ...input,
            version: versionWithoutMode
        });

        expect(parsed.version).not.toHaveProperty('sendMode');
        expect(NewsletterScheduleVersionSchema.shape.sendMode.safeParse(undefined).success).toBe(
            false
        );
    });

    it.each([
        [{ frequency: 'daily', timeOfDayMinutes: 0 }, 3],
        [recurrence, 12],
        [{ frequency: 'monthly', timeOfDayMinutes: 1439, dayOfMonth: 28 }, 24]
    ])('applies frequency defaults and keeps reordered root block keys for %j', (value, hours) => {
        const parsed = CreateNewsletterScheduleSchema.parse({ ...input, recurrence: value });

        expect(parsed.version).toMatchObject({
            catchUpWindowHours: hours,
            softCapPolicy: 'respect',
            bodies: [body]
        });
    });

    it.each([
        { ...recurrence, weekday: undefined },
        { ...recurrence, weekday: 8 },
        { ...recurrence, frequency: 'daily' },
        { ...recurrence, timeOfDayMinutes: 1440 },
        { frequency: 'monthly', timeOfDayMinutes: 0, dayOfMonth: 29 }
    ])('rejects invalid recurrence %j', (value) => {
        expect(RecurrenceSchema.safeParse(value).success).toBe(false);
    });

    it.each([
        { contentType: undefined },
        { enabledLocales: [] },
        { enabledLocales: ['fr'] },
        { bodies: [] },
        { blocks: [block, block] },
        { blocks: [{ ...block, minItems: 3 }, other] },
        { bodies: [body, body] },
        { bodies: [{ ...body, subject: 'a'.repeat(121) }] },
        { bodies: [{ ...body, publicName: 'a'.repeat(81) }] },
        { bodies: [{ ...body, bodyJson: { type: 'doc', content: [nodes[0]] } }] },
        { bodies: [{ ...body, bodyJson: { type: 'doc', content: [...nodes, nodes[0]] } }] },
        {
            bodies: [
                {
                    ...body,
                    bodyJson: {
                        type: 'doc',
                        content: [
                            ...nodes,
                            { type: 'dynamicBlock', attrs: { blockKey: 'k-unknown', config: '{}' } }
                        ]
                    }
                }
            ]
        },
        {
            bodies: [
                {
                    ...body,
                    bodyJson: {
                        type: 'doc',
                        content: [
                            {
                                type: 'dynamicBlock',
                                attrs: { blockKey: block.blockKey, config: block }
                            },
                            nodes[0]
                        ]
                    }
                }
            ]
        }
    ])('rejects invalid version input %j', (override) => {
        expect(
            CreateNewsletterScheduleSchema.safeParse({
                ...input,
                version: { ...version, ...override }
            }).success
        ).toBe(false);
    });

    describe.each([
        {
            operation: 'creation',
            schema: CreateNewsletterScheduleRequestSchema,
            wrap: (payload: unknown) => ({ ...input, version: payload }),
            path: ['version']
        },
        {
            operation: 'replacement',
            schema: CreateNewsletterScheduleVersionRequestSchema,
            wrap: (payload: object) => ({ ...payload, expectedVersionId: crypto.randomUUID() }),
            path: []
        }
    ])('$operation validation', ({ schema, wrap, path }) => {
        it.each([
            undefined,
            null
        ])('requires role segmentation for What’s New (got %s)', (segmentBy) => {
            const config = {
                ...block,
                entityType: 'WHATS_NEW',
                source: 'published_since_last_edition',
                ifBelowMin: 'skip_run'
            };
            const payload = {
                ...version,
                ...(segmentBy === undefined ? {} : { segmentBy }),
                blocks: [config],
                bodies: [
                    {
                        ...body,
                        bodyJson: {
                            type: 'doc',
                            content: [
                                {
                                    type: 'dynamicBlock',
                                    attrs: {
                                        blockKey: config.blockKey,
                                        config: JSON.stringify(config)
                                    }
                                }
                            ]
                        }
                    }
                ]
            };

            const result = schema.safeParse(wrap(payload));

            if (segmentBy === undefined && path.length === 0) {
                expect(result.success).toBe(true);
                expect(result.data).not.toHaveProperty('segmentBy');
                return;
            }
            expect(result.error?.issues).toContainEqual(
                expect.objectContaining({
                    path: [...path, 'segmentBy'],
                    message: 'What’s New blocks require role segmentation'
                })
            );
            expect(schema.safeParse(wrap({ ...payload, segmentBy: 'roles' })).success).toBe(true);
        });

        it.each([
            { scenario: 'without version blocks', blocks: [], roots: [] },
            { scenario: 'alongside all required root keys', blocks: version.blocks, roots: nodes }
        ])('rejects nested dynamic blocks $scenario', ({ blocks, roots }) => {
            const bodyJson = {
                type: 'doc',
                content: [
                    ...roots,
                    {
                        type: 'blockquote',
                        content: [{ type: 'blockquote', content: nodes.slice(0, 1) }]
                    }
                ]
            };

            const result = schema.safeParse(
                wrap({ ...version, blocks, bodies: [{ ...body, bodyJson }] })
            );

            expect(result.error?.issues ?? []).toContainEqual(
                expect.objectContaining({ path: [...path, 'bodies', 0, 'bodyJson'] })
            );
        });

        it('rejects malformed inline JSON for a matching root key', () => {
            const bodyJson = {
                type: 'doc',
                content: [
                    ...nodes.slice(0, 1),
                    {
                        type: 'dynamicBlock',
                        attrs: { blockKey: block.blockKey, config: 'not json' }
                    }
                ]
            };

            const result = schema.safeParse(wrap({ ...version, bodies: [{ ...body, bodyJson }] }));

            expect(result.error?.issues ?? []).toContainEqual(
                expect.objectContaining({ path: [...path, 'bodies', 0, 'bodyJson'] })
            );
        });

        it('rejects repeated enabled locales', () => {
            const payload = wrap({ ...version, enabledLocales: ['es', 'pt', 'es'] });

            const result = schema.safeParse(payload);

            expect(result.error?.issues ?? []).toContainEqual(
                expect.objectContaining({ path: [...path, 'enabledLocales'] })
            );
        });
    });

    it('enforces the daily interval and the storage ceiling, while accepting review modes', () => {
        const daily = { frequency: 'daily', timeOfDayMinutes: 0 };
        const versionSchema = createNewsletterScheduleVersionSchema({
            frequency: NewsletterScheduleFrequencyEnum.DAILY
        });

        expect(versionSchema.parse({ ...version, sendMode: 'approval' }).catchUpWindowHours).toBe(
            3
        );
        expect(
            CreateNewsletterScheduleSchema.safeParse({
                ...input,
                recurrence: daily,
                version: { ...version, sendMode: 'window', catchUpWindowHours: 24 }
            }).success
        ).toBe(true);
        expect(
            CreateNewsletterScheduleSchema.safeParse({
                ...input,
                recurrence: daily,
                version: { ...version, catchUpWindowHours: 25 }
            }).success
        ).toBe(false);
        expect(versionSchema.safeParse({ ...version, catchUpWindowHours: 25 }).success).toBe(false);
        expect(
            CreateNewsletterScheduleSchema.safeParse({
                ...input,
                recurrence: { frequency: 'monthly', timeOfDayMinutes: 0, dayOfMonth: 1 },
                version: { ...version, catchUpWindowHours: 169 }
            }).success
        ).toBe(false);
        expect(CreateNewsletterScheduleSchema.safeParse({ ...input, maxEditions: 0 }).success).toBe(
            false
        );
    });

    it('accepts page and pageSize as admin query parameters', () => {
        expect(
            NewsletterScheduleAdminSearchSchema.parse({ page: '2', pageSize: '5', state: 'paused' })
        ).toEqual({ page: 2, pageSize: 5, state: 'paused' });
    });
});
