import type { InsertNewsletterScheduleRun } from '@repo/db';
import {
    getDb,
    newsletterCampaigns,
    newsletterScheduleVersions,
    newsletterScheduleRuns as runs
} from '@repo/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { ServiceContext } from '../../../types/index.js';
import { writeSchedule } from './newsletter-schedule.repository.js';
import type { PlannedCampaign, RunPlan } from './schedule-run.types.js';

type RunStatus = InsertNewsletterScheduleRun['status'];
type Tx = ServiceContext['tx'];
type RunSlot = Pick<
    InsertNewsletterScheduleRun,
    'scheduleId' | 'versionId' | 'slotAt' | 'isLate' | 'claimToken' | 'claimedAt'
>;
type TransitionPatch = Pick<
    InsertNewsletterScheduleRun,
    'statusReason' | 'generatedAt' | 'finishedAt' | 'sentAt' | 'report' | 'warnings' | 'updatedAt'
>;

async function insertRun({
    values,
    tx
}: {
    readonly values: InsertNewsletterScheduleRun;
    readonly tx?: Tx;
}) {
    const [row] = await (tx ?? getDb())
        .insert(runs)
        .values(values)
        .onConflictDoNothing({ target: [runs.scheduleId, runs.slotAt] })
        .returning({ id: runs.id });
    return row ?? null;
}

/** Claim a slot once; a competing insert is an ordinary no-op. */
export async function claimRun({ tx, ...slot }: RunSlot & { readonly tx?: Tx }) {
    return insertRun({ values: { ...slot, status: 'claimed' }, tx });
}

/** Record an intentionally unclaimed slot without replacing existing history. */
export async function insertTerminalRun({
    tx,
    status,
    reason,
    now,
    ...slot
}: RunSlot & {
    readonly status: 'missed' | 'skipped_manual' | 'skipped_paused' | 'skipped_empty';
    readonly reason: string;
    readonly now: Date;
    readonly tx?: Tx;
}) {
    return insertRun({
        values: {
            ...slot,
            status,
            statusReason: reason,
            claimedAt: slot.claimedAt ?? now,
            finishedAt: now
        },
        tx
    });
}

/** Compare-and-set a run; callers must stop when ownership of the transition is lost. */
export async function transitionRun({
    id,
    from,
    to,
    patch,
    tx,
    claim
}: {
    readonly id: string;
    readonly from: RunStatus;
    readonly to: RunStatus;
    readonly patch: TransitionPatch;
    readonly tx?: Tx;
    readonly claim?: Pick<RunSlot, 'scheduleId' | 'versionId' | 'slotAt'>;
}): Promise<boolean> {
    const rows = await (tx ?? getDb())
        .update(runs)
        .set({ ...patch, status: to })
        .where(
            and(
                eq(runs.id, id),
                eq(runs.status, from),
                claim
                    ? and(
                          eq(runs.scheduleId, claim.scheduleId),
                          eq(runs.versionId, claim.versionId),
                          eq(runs.slotAt, claim.slotAt)
                      )
                    : undefined
            )
        )
        .returning({ id: runs.id });
    return rows.length > 0;
}

/** Write a plan exactly once. CAS first, so a loser never attempts the draft inserts. */
export async function commitRun({
    plan,
    runId,
    now
}: {
    readonly plan: RunPlan;
    readonly runId: string;
    readonly now: Date;
}) {
    return writeSchedule({
        ctx: {},
        write: async (tx) => {
            const skip = plan.decision === 'skip_run';
            const updated = await transitionRun({
                id: runId,
                from: 'claimed',
                to: skip ? 'skipped_empty' : 'generated',
                claim: plan,
                tx,
                patch: {
                    report: plan.report,
                    warnings: [...plan.warnings],
                    statusReason: plan.statusReason,
                    updatedAt: now,
                    ...(skip ? { finishedAt: now } : { generatedAt: now })
                }
            });
            if (!updated) return { status: 'lost' as const };
            if (skip) return { status: 'skipped_empty' as const };
            const drafts: { id: string; campaign: PlannedCampaign }[] = [];
            for (const campaign of plan.campaigns) {
                const [row] = await tx
                    .insert(newsletterCampaigns)
                    .values({
                        status: 'draft',
                        createdBy: plan.createdBy,
                        contentType: plan.contentType,
                        scheduleId: plan.scheduleId,
                        runId,
                        localeFilter: campaign.locale,
                        segmentKey: campaign.segmentKey,
                        title: campaign.title,
                        subject: campaign.subject,
                        bodyJson: campaign.bodyJson
                    })
                    .returning({ id: newsletterCampaigns.id });
                if (!row) throw new Error('Draft insert returned no row');
                drafts.push({ id: row.id, campaign });
            }
            return { status: 'generated' as const, drafts };
        }
    });
}

/** Read the frozen soft-cap policy and slot for a generated campaign. */
export async function getRunAudienceContext({
    runId,
    tx
}: {
    readonly runId: string;
    readonly tx?: Tx;
}) {
    const [row] = await (tx ?? getDb())
        .select({ policy: newsletterScheduleVersions.softCapPolicy, slotAt: runs.slotAt })
        .from(runs)
        .innerJoin(newsletterScheduleVersions, eq(runs.versionId, newsletterScheduleVersions.id))
        .where(eq(runs.id, runId));
    return row;
}

/** A no-audience send leaves a draft; never cancel something that already started sending. */
export async function cancelEmptyDraft({
    id,
    runId,
    now
}: {
    readonly id: string;
    readonly runId: string;
    readonly now: Date;
}) {
    const rows = await getDb()
        .update(newsletterCampaigns)
        .set({ status: 'cancelled', updatedAt: now })
        .where(
            and(
                eq(newsletterCampaigns.id, id),
                eq(newsletterCampaigns.runId, runId),
                eq(newsletterCampaigns.status, 'draft'),
                isNull(newsletterCampaigns.deletedAt)
            )
        )
        .returning({ id: newsletterCampaigns.id });
    return rows.length > 0;
}

/** Fetch the snapshot persisted by successful campaign dispatch. */
export async function readSentSnapshot({
    id,
    runId
}: {
    readonly id: string;
    readonly runId: string;
}) {
    const [row] = await getDb()
        .select({ content: newsletterCampaigns.resolvedBodyJson })
        .from(newsletterCampaigns)
        .where(and(eq(newsletterCampaigns.id, id), eq(newsletterCampaigns.runId, runId)));
    if (!row) throw new Error('Dispatched campaign is missing');
    return row.content;
}
