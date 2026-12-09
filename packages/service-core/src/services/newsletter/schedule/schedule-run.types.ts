import type {
    SelectNewsletterSchedule,
    SelectNewsletterScheduleBody,
    SelectNewsletterScheduleVersion
} from '@repo/db';
import type { NewsletterScheduleBody } from '@repo/schemas';
import type { DynamicSourcePort } from '../dynamic/dynamic-source.port.js';
import type {
    BlockHistoryEntry,
    ResolutionReport,
    ResolvedBlock
} from '../dynamic/resolution.types.js';

/** Immutable inputs for generation and dry reads of the same edition. */
export interface ResolveRunInput {
    readonly schedule: Pick<SelectNewsletterSchedule, 'id' | 'name' | 'createdBy'> &
        Partial<Pick<SelectNewsletterSchedule, 'activatedAt'>>;
    readonly version: Pick<
        SelectNewsletterScheduleVersion,
        'id' | 'contentType' | 'sendMode' | 'softCapPolicy' | 'enabledLocales' | 'blocks'
    > &
        Partial<Pick<SelectNewsletterScheduleVersion, 'segmentBy'>>;
    readonly bodies: readonly Pick<
        SelectNewsletterScheduleBody,
        'locale' | 'subject' | 'bodyJson' | 'publicName'
    >[];
    readonly slotAt: Date;
    readonly now: Date;
    readonly history: readonly BlockHistoryEntry[];
    readonly port: DynamicSourcePort;
    readonly weeklyCap?: number;
}

/** One locale/segment combination in an edition. */
export interface PlannedCampaign {
    readonly locale: NewsletterScheduleBody['locale'];
    readonly segmentKey: string;
    readonly recipientIds?: readonly string[];
    readonly audienceRoles?: readonly string[];
    readonly subject: string;
    readonly publicName: string;
    readonly title: string;
    readonly bodyJson: NewsletterScheduleBody['bodyJson'];
    readonly itemsByBlock: readonly ResolvedBlock[];
}

/** Read-only generation output persisted only by commitRun. */
export interface RunPlan {
    readonly scheduleId: string;
    readonly versionId: string;
    readonly slotAt: Date;
    readonly createdBy: string;
    readonly contentType: ResolveRunInput['version']['contentType'];
    readonly decision: 'send' | 'skip_run';
    readonly statusReason: 'below_min' | 'no_audience' | null;
    readonly report: ResolutionReport;
    readonly warnings: readonly string[];
    readonly campaigns: readonly PlannedCampaign[];
}
