import { z } from 'zod';
import { NewsletterScheduleFrequencyEnum } from '../../enums/newsletter-schedule-frequency.enum.js';
import { NewsletterScheduleSendModeEnum } from '../../enums/newsletter-schedule-send-mode.enum.js';
import { NewsletterSoftCapPolicyEnum } from '../../enums/newsletter-soft-cap-policy.enum.js';
import { MAX_NEWSLETTER_DYNAMIC_BLOCKS } from './newsletter-dynamic-block.schema.js';
import {
    NewsletterScheduleBodyInputSchema,
    NewsletterScheduleLimitsSchema,
    NewsletterScheduleSchema,
    NewsletterScheduleVersionSchema,
    RecurrenceSchema
} from './newsletter-schedule.schema.js';

const catchUpDefaults = {
    [NewsletterScheduleFrequencyEnum.DAILY]: 3,
    [NewsletterScheduleFrequencyEnum.WEEKLY]: 12,
    [NewsletterScheduleFrequencyEnum.MONTHLY]: 24
} as const;

const intervalHours = {
    [NewsletterScheduleFrequencyEnum.DAILY]: 24,
    [NewsletterScheduleFrequencyEnum.WEEKLY]: 168,
    [NewsletterScheduleFrequencyEnum.MONTHLY]: 672
} as const;

const dynamicNodeAttrsSchema = z.object({ blockKey: z.string(), config: z.string() });

const versionInputSchema = NewsletterScheduleVersionSchema.pick({
    sendMode: true,
    softCapPolicy: true,
    contentType: true,
    segmentBy: true,
    enabledLocales: true,
    catchUpWindowHours: true,
    reviewWindowHours: true,
    blocks: true
})
    .extend({
        blocks: NewsletterScheduleVersionSchema.shape.blocks.max(MAX_NEWSLETTER_DYNAMIC_BLOCKS),
        softCapPolicy: NewsletterScheduleVersionSchema.shape.softCapPolicy.default(
            NewsletterSoftCapPolicyEnum.RESPECT
        ),
        catchUpWindowHours: NewsletterScheduleVersionSchema.shape.catchUpWindowHours.optional(),
        reviewWindowHours: NewsletterScheduleVersionSchema.shape.reviewWindowHours.optional(),
        bodies: z.array(NewsletterScheduleBodyInputSchema).min(1)
    })
    .strict();

function requireWhatsNewRoleSegmentation(
    {
        segmentBy,
        blocks
    }: Readonly<Pick<z.output<typeof versionInputSchema>, 'segmentBy' | 'blocks'>>,
    ctx: z.RefinementCtx
): void {
    if (segmentBy !== 'roles' && blocks.some(({ entityType }) => entityType === 'WHATS_NEW')) {
        ctx.addIssue({
            code: 'custom',
            path: ['segmentBy'],
            message: 'What’s New blocks require role segmentation'
        });
    }
}

function validateVersionBlocks(
    {
        blocks,
        bodies,
        sendMode,
        reviewWindowHours
    }: Readonly<
        Omit<z.output<typeof versionInputSchema>, 'sendMode'> & {
            sendMode?: NewsletterScheduleSendModeEnum;
        }
    >,
    ctx: z.RefinementCtx
): void {
    if (
        (sendMode ?? NewsletterScheduleSendModeEnum.AUTO) === NewsletterScheduleSendModeEnum.AUTO &&
        reviewWindowHours != null
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['reviewWindowHours'],
            message: 'Auto mode cannot have a review window'
        });
    }
    const expectedKeys = new Set(blocks.map(({ blockKey }) => blockKey));
    if (expectedKeys.size !== blocks.length) {
        ctx.addIssue({
            code: 'custom',
            path: ['blocks'],
            message: 'Block keys must be unique'
        });
    }

    const bodyLocales = new Set<string>();
    for (const [index, body] of bodies.entries()) {
        if (bodyLocales.has(body.locale)) {
            ctx.addIssue({
                code: 'custom',
                path: ['bodies', index, 'locale'],
                message: 'Only one body is allowed per locale'
            });
        }
        bodyLocales.add(body.locale);

        const bodyPath = ['bodies', index, 'bodyJson'];
        const descendants = body.bodyJson.content.flatMap((node) => node.content ?? []);
        for (let node = descendants.pop(); node; node = descendants.pop()) {
            if (node.type === 'dynamicBlock') {
                ctx.addIssue({
                    code: 'custom',
                    path: bodyPath,
                    message: 'Dynamic blocks must be direct children of the document'
                });
                break;
            }
            for (const child of node.content ?? []) descendants.push(child);
        }

        const keys = new Set<string>();
        let matches = true;
        for (const node of body.bodyJson.content) {
            if (node.type !== 'dynamicBlock') continue;
            const attrs = dynamicNodeAttrsSchema.safeParse(node.attrs);
            if (
                !attrs.success ||
                !expectedKeys.has(attrs.data.blockKey) ||
                keys.has(attrs.data.blockKey)
            ) {
                matches = false;
                break;
            }
            // The version owns settings; body nodes only reference the stable key.
            keys.add(attrs.data.blockKey);
            try {
                JSON.parse(attrs.data.config);
            } catch {
                ctx.addIssue({
                    code: 'custom',
                    path: bodyPath,
                    message: 'Dynamic block config must be valid JSON'
                });
            }
        }
        if (!matches || keys.size !== expectedKeys.size) {
            ctx.addIssue({
                code: 'custom',
                path: bodyPath,
                message: 'Each body must reference every version block key exactly once'
            });
        }
    }
}

/** Full replacement payload; an omitted segmentBy inherits the current version's value. */
export const CreateNewsletterScheduleVersionSchema = versionInputSchema.superRefine(
    (version, ctx) => {
        if (version.segmentBy !== undefined) requireWhatsNewRoleSegmentation(version, ctx);
        validateVersionBlocks(version, ctx);
    }
);

/** Validated new-version payload before applying frequency-specific defaults. */
export type CreateNewsletterScheduleVersion = z.infer<typeof CreateNewsletterScheduleVersionSchema>;

/** Validates effective segmentation after inheritance and applies the schedule's recurrence limits. */
export function createNewsletterScheduleVersionSchema({
    frequency
}: {
    readonly frequency: NewsletterScheduleFrequencyEnum;
}) {
    return versionInputSchema
        .superRefine((version, ctx) => {
            requireWhatsNewRoleSegmentation(version, ctx);
            validateVersionBlocks(version, ctx);
        })
        .refine(
            ({ catchUpWindowHours }) =>
                catchUpWindowHours === undefined || catchUpWindowHours <= intervalHours[frequency],
            {
                path: ['catchUpWindowHours'],
                message: 'Catch-up window must not exceed the recurrence interval'
            }
        )
        .transform((version) => ({
            ...version,
            catchUpWindowHours: version.catchUpWindowHours ?? catchUpDefaults[frequency]
        }));
}

/** Creates a paused schedule with recurrence and the initial immutable version. */
export const CreateNewsletterScheduleSchema = NewsletterScheduleLimitsSchema.partial()
    .extend({
        name: NewsletterScheduleSchema.shape.name,
        recurrence: RecurrenceSchema,
        // Creation leaves a missing mode to the service default; replacements require it.
        version: versionInputSchema.partial({ sendMode: true }).superRefine((version, ctx) => {
            requireWhatsNewRoleSegmentation(version, ctx);
            validateVersionBlocks(version, ctx);
        })
    })
    .strict()
    .transform((input, ctx) => {
        // The version was already parsed; only apply the rule that needs the parent frequency.
        const { frequency } = input.recurrence;
        const catchUpWindowHours = input.version.catchUpWindowHours ?? catchUpDefaults[frequency];
        if (catchUpWindowHours > intervalHours[frequency]) {
            ctx.addIssue({
                code: 'custom',
                path: ['version', 'catchUpWindowHours'],
                message: 'Catch-up window must not exceed the recurrence interval'
            });
            return z.NEVER;
        }
        return { ...input, version: { ...input.version, catchUpWindowHours } };
    });

/** Validated initial schedule and version, including the applied catch-up default. */
export type CreateNewsletterSchedule = z.infer<typeof CreateNewsletterScheduleSchema>;
