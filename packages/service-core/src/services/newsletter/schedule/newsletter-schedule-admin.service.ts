import { randomUUID } from 'node:crypto';
import { NewsletterScheduleAdminModel } from '@repo/db';
import {
    NewsletterScheduleCalendarQuerySchema,
    NewsletterScheduleHistoryQuerySchema,
    NewsletterScheduleLocaleSchema,
    NewsletterScheduleParamsSchema,
    NewsletterScheduleRunDetailSchema,
    NewsletterScheduleRunParamsSchema,
    NewsletterScheduleRunsQuerySchema,
    NewsletterScheduleTestSendRequestSchema,
    NewsletterScheduleVersionParamsSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import type { z } from 'zod';
import type { Actor, ServiceConfig } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import type { INewsletterDeliveryService } from '../newsletter-campaign.service.js';
import { checkCanViewSchedule } from './newsletter-schedule.permissions.js';
import { readSchedule, readScheduleBodies } from './newsletter-schedule.repository.js';
import { NewsletterScheduleService } from './newsletter-schedule.service.js';
import { getCalendar } from './schedule-calendar.js';
import { scheduleError } from './schedule-errors.js';
import { type planSimulation, simulateRun, simulationSnapshot } from './simulate-run.js';

const versionList = NewsletterScheduleParamsSchema.extend(
    NewsletterScheduleHistoryQuerySchema.shape
);
const runList = NewsletterScheduleParamsSchema.extend(NewsletterScheduleRunsQuerySchema.shape);
const calendarInput = NewsletterScheduleParamsSchema.extend(
    NewsletterScheduleCalendarQuerySchema.shape
);
const testSendInput = NewsletterScheduleParamsSchema.extend(
    NewsletterScheduleTestSendRequestSchema.shape
);

type Dependencies = Omit<
    Parameters<typeof simulateRun>[0],
    'scheduleId' | 'now' | 'slotAt' | 'onResolved'
> & {
    readonly deliveryService: Pick<INewsletterDeliveryService, 'sendTestEmailFromContent'>;
    readonly getActorEmail: (input: { readonly actor: Actor }) => Promise<string>;
    readonly now?: () => Date;
};

type PinnedSimulation = Readonly<{
    actorId: string;
    expiresAt: number;
    resolved: Omit<Awaited<ReturnType<typeof planSimulation>>, 'bodies'>;
}>;
const previewLifetimeMs = 10 * 60_000;
const maxPreviews = 64;

/** Expose schedule history, previews and lifecycle operations to staff. */
export class NewsletterScheduleAdminService extends NewsletterScheduleService {
    // The API uses a process-wide service. Cache misses fail closed and require another preview.
    private readonly pinned = new Map<string, PinnedSimulation>();
    private readonly history = new NewsletterScheduleAdminModel();

    constructor(
        config: ServiceConfig,
        private readonly deps: Dependencies
    ) {
        super(config, deps);
    }

    /** List version metadata for a live template. */
    listVersions(actor: Actor, input: z.input<typeof versionList>) {
        return this.runWithLoggingAndValidation({
            methodName: 'listVersions',
            input: { ...input, actor },
            schema: versionList,
            authorize: checkCanViewSchedule,
            execute: async (data) => {
                const result = await this.history.listVersions(data);
                if (!result)
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Newsletter schedule not found'
                    );
                return result;
            }
        });
    }

    /** Read an immutable version and bodies, masking foreign child IDs. */
    getVersion(actor: Actor, input: z.input<typeof NewsletterScheduleVersionParamsSchema>) {
        return this.runWithLoggingAndValidation({
            methodName: 'getVersion',
            input: { ...input, actor },
            schema: NewsletterScheduleVersionParamsSchema,
            authorize: checkCanViewSchedule,
            execute: async (data) => {
                await readSchedule({ scheduleId: data.scheduleId });
                const version = await this.history.findVersion(data);
                if (!version)
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Newsletter version not found'
                    );
                return { version, bodies: await readScheduleBodies({ versionId: version.id }) };
            }
        });
    }

    /** List the template's runs with an optional status filter. */
    listRuns(actor: Actor, input: z.input<typeof runList>) {
        return this.runWithLoggingAndValidation({
            methodName: 'listRuns',
            input: { ...input, actor },
            schema: runList,
            authorize: checkCanViewSchedule,
            execute: async (data) => {
                const result = await this.history.listRuns(data);
                if (!result)
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Newsletter schedule not found'
                    );
                return result;
            }
        });
    }

    /** Read a run with its report, grouped items and every localized campaign. */
    getRun(actor: Actor, input: z.input<typeof NewsletterScheduleRunParamsSchema>) {
        return this.runWithLoggingAndValidation({
            methodName: 'getRun',
            input: { ...input, actor },
            schema: NewsletterScheduleRunParamsSchema,
            authorize: checkCanViewSchedule,
            execute: async (data) => {
                const detail = await this.history.findRun(data);
                if (!detail)
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Newsletter run not found');
                const itemsByBlock = new Map<string, typeof detail.runItems>();
                for (const item of detail.runItems) {
                    const block = itemsByBlock.get(item.blockKey);
                    if (block) block.push(item);
                    else itemsByBlock.set(item.blockKey, [item]);
                }
                const representative = new Map<string, { id: string; acknowledged: boolean }>();
                const campaigns = detail.runCampaigns.map(
                    ({ locale, id, segmentKey, status, enqueuedAt }) => {
                        const language = NewsletterScheduleLocaleSchema.parse(locale);
                        const current = representative.get(language);
                        const acknowledged = enqueuedAt !== null;
                        if (!current || (acknowledged && !current.acknowledged)) {
                            representative.set(language, { id, acknowledged });
                        }
                        return NewsletterScheduleRunDetailSchema.shape.campaigns.element.parse({
                            locale: language,
                            segmentKey,
                            campaignId: id,
                            status
                        });
                    }
                );
                return {
                    run: detail.run,
                    itemsByBlock: Object.fromEntries(itemsByBlock),
                    campaigns,
                    campaignIdsByLocale: Object.fromEntries(
                        Array.from(representative, ([locale, { id }]) => [locale, id])
                    )
                };
            }
        });
    }

    /** Simulate an edition without claiming any slots. */
    simulate(actor: Actor, input: z.input<typeof NewsletterScheduleParamsSchema>) {
        return this.runWithLoggingAndValidation({
            methodName: 'simulate',
            input: { ...input, actor },
            schema: NewsletterScheduleParamsSchema,
            authorize: checkCanViewSchedule,
            execute: async ({ scheduleId }) => {
                const simulationId = randomUUID();
                const response = await simulateRun({
                    ...this.deps,
                    scheduleId,
                    now: this.now(),
                    onResolved: ({ schedule, version, plan }) => {
                        const now = this.now().getTime();
                        for (const [id, entry] of this.pinned) {
                            if (entry.expiresAt <= now || this.pinned.size >= maxPreviews) {
                                this.pinned.delete(id);
                            }
                        }
                        this.pinned.set(simulationId, {
                            actorId: actor.id,
                            expiresAt: now + previewLifetimeMs,
                            resolved: { schedule, version, plan }
                        });
                    }
                });
                return { ...response, simulationId };
            }
        });
    }

    /** Read the projected calendar. */
    calendar(actor: Actor, input: z.input<typeof calendarInput>) {
        return this.runWithLoggingAndValidation({
            methodName: 'calendar',
            input: { ...input, actor },
            schema: calendarInput,
            authorize: checkCanViewSchedule,
            execute: (data) => getCalendar({ ...data, now: this.now() })
        });
    }

    /** Send the selected locale and segment from the pinned simulation. */
    testSendSimulation(actor: Actor, input: z.input<typeof testSendInput>) {
        return this.runWithLoggingAndValidation({
            methodName: 'testSendSimulation',
            input: { ...input, actor },
            schema: testSendInput,
            authorize: ({ actor }) => {
                if (!actor.permissions.includes(PermissionEnum.NEWSLETTER_CAMPAIGN_SEND)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Newsletter send permission required'
                    );
                }
            },
            execute: async (
                { scheduleId, simulationId, locale, segmentKey = '', toEmail },
                actor
            ) => {
                const schedule = await readSchedule({ scheduleId });
                const pinned = this.pinned.get(simulationId);
                if (
                    !pinned ||
                    pinned.actorId !== actor.id ||
                    pinned.expiresAt <= this.now().getTime() ||
                    pinned.resolved.schedule.id !== scheduleId ||
                    pinned.resolved.version.id !== schedule.currentVersionId
                ) {
                    throw scheduleError({ reason: 'SCHEDULE_SIMULATION_STALE' });
                }
                const { plan } = pinned.resolved;
                const campaign = plan.campaigns.find(
                    (item) => item.locale === locale && item.segmentKey === segmentKey
                );
                if (!campaign)
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'Simulation did not generate this locale and segment',
                        undefined,
                        'SIMULATION_LOCALE_NOT_GENERATED'
                    );
                const { resolvedBodyJson } = simulationSnapshot({ campaign });
                const result = await this.deps.deliveryService.sendTestEmailFromContent({
                    campaign: {
                        id: scheduleId,
                        title: pinned.resolved.schedule.name,
                        subject: campaign.subject,
                        bodyJson: campaign.bodyJson
                    },
                    schedule: { id: scheduleId, publicName: campaign.publicName },
                    toEmail: toEmail ?? (await this.deps.getActorEmail({ actor })),
                    locale,
                    resolvedBodyJson
                });
                if (result.error)
                    throw new ServiceError(
                        result.error.code,
                        result.error.message,
                        result.error.details,
                        result.error.reason
                    );
                return { sent: true as const, sentTo: result.data.sentTo };
            }
        });
    }
}
