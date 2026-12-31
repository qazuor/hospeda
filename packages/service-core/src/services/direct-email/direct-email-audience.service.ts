/**
 * @module direct-email-audience.service
 *
 * Who a direct email to a group reaches (HOS-3820).
 *
 * {@link DirectEmailAudienceService.resolveAudience} is the only place that decides it: the
 * preview and the send both call it, so they cannot disagree. Being off the newsletter is
 * never looked at, in either direction (owner decision).
 */

import { createHash } from 'node:crypto';
import {
    type DirectEmailAudienceCandidate,
    DirectEmailAudienceModel,
    DirectEmailSegmentModel
} from '@repo/db';
import type {
    DirectEmailAudiencePreview,
    DirectEmailExclusionReason,
    DirectEmailSegmentKey,
    DirectEmailSegmentList
} from '@repo/schemas';
import {
    DIRECT_EMAIL_AUDIENCE_SAMPLE_SIZE,
    DIRECT_EMAIL_SEGMENTS,
    DirectEmailExclusionReasonSchema,
    DirectEmailSegmentKeySchema,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { checkCanViewDirectEmail } from './direct-email.permissions.js';

/** One person a group send writes to. */
export interface DirectEmailAudienceRecipient {
    readonly userId: string;
    /** Address, trimmed and lowercased; unique within the audience. */
    readonly email: string;
}

/** Who a group send reaches and who it leaves out. */
export interface DirectEmailAudience {
    readonly recipients: readonly DirectEmailAudienceRecipient[];
    readonly excluded: Readonly<Record<DirectEmailExclusionReason, number>>;
    /** Hash of the sorted recipients: it changes when one person replaces another. */
    readonly revision: string;
}

/** Constructor options of {@link DirectEmailAudienceService}. */
export interface DirectEmailAudienceServiceOptions {
    /**
     * Keyed fingerprint of an address. The mail log keeps it instead of the address when a
     * bounced account closes, so without it such an address would look clean.
     */
    readonly fingerprintAddress: (input: { readonly address: string }) => string;
    /** Clock of the preview. */
    readonly now?: () => Date;
    readonly segmentModel?: DirectEmailSegmentModel;
    readonly audienceModel?: DirectEmailAudienceModel;
}

const PreviewInputSchema = z.object({ segment: z.string() });

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Order of two strings by code unit: the same on every machine, unlike a locale order. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** First reason that leaves a person out, in the order of the catalogue, or `null`. */
function exclusionOf(input: {
    readonly candidate: DirectEmailAudienceCandidate;
    readonly bouncedByFingerprint: boolean;
    readonly addressTaken: boolean;
}): DirectEmailExclusionReason | null {
    const { candidate } = input;
    const applies: Readonly<Record<DirectEmailExclusionReason, boolean>> = {
        deleted: candidate.deleted,
        banned: candidate.banned,
        internal: candidate.internal,
        unverified: !candidate.verified,
        opted_out: candidate.optedOut,
        bounced: candidate.bounced || input.bouncedByFingerprint,
        recently_mailed: candidate.recentlyMailed,
        duplicate_address: input.addressTaken
    };
    return DirectEmailExclusionReasonSchema.options.find((reason) => applies[reason]) ?? null;
}

/**
 * Lists the groups of a direct email and resolves who is in one.
 *
 * @example
 * ```ts
 * const svc = new DirectEmailAudienceService({ logger }, { fingerprintAddress });
 * const { recipients, revision } = await svc.resolveAudience({ segment, now: new Date() });
 * ```
 */
export class DirectEmailAudienceService extends BaseService {
    static readonly ENTITY_NAME = 'directEmailAudience';
    protected override readonly entityName = DirectEmailAudienceService.ENTITY_NAME;

    private readonly fingerprintAddress: DirectEmailAudienceServiceOptions['fingerprintAddress'];
    private readonly now: () => Date;
    private readonly segmentModel: DirectEmailSegmentModel;
    private readonly audienceModel: DirectEmailAudienceModel;

    constructor(config: ServiceConfig, options: DirectEmailAudienceServiceOptions) {
        super(config, DirectEmailAudienceService.ENTITY_NAME);
        this.fingerprintAddress = options.fingerprintAddress;
        this.now = options.now ?? (() => new Date());
        this.segmentModel = options.segmentModel ?? new DirectEmailSegmentModel();
        this.audienceModel = options.audienceModel ?? new DirectEmailAudienceModel();
    }

    /**
     * Who a group send reaches at a given moment. Checks no permission: it is the building
     * block of the preview and of the send, which check their own. Never return its
     * `recipients` in a response.
     *
     * @param input.segment - Key of the group
     * @param input.now - The moment of the send
     * @param input.tx - Optional transaction
     * @returns The recipients, how many people each reason left out, and the revision
     */
    public async resolveAudience(input: {
        readonly segment: DirectEmailSegmentKey;
        readonly now: Date;
        readonly tx?: ServiceContext['tx'];
    }): Promise<DirectEmailAudience> {
        const { segment, now, tx } = input;
        const userIds = await this.segmentModel.findUserIds({ segment, now, tx });
        const candidates = (await this.audienceModel.findCandidates({ userIds, now, tx })).map(
            (candidate) => ({
                candidate,
                fingerprint: this.fingerprintAddress({ address: candidate.email })
            })
        );
        const bounced = await this.audienceModel.findBouncedFingerprints({
            fingerprints: candidates.map(({ fingerprint }) => fingerprint),
            tx
        });

        const excluded = Object.fromEntries(
            DirectEmailExclusionReasonSchema.options.map((reason) => [reason, 0])
        ) as Record<DirectEmailExclusionReason, number>;
        const recipients = new Map<string, DirectEmailAudienceRecipient>();
        for (const { candidate, fingerprint } of candidates) {
            const reason = exclusionOf({
                candidate,
                bouncedByFingerprint: bounced.has(fingerprint),
                addressTaken: recipients.has(candidate.email)
            });
            if (reason) excluded[reason] += 1;
            else {
                recipients.set(candidate.email, {
                    userId: candidate.userId,
                    email: candidate.email
                });
            }
        }
        const sorted = [...recipients.values()].sort((a, b) => compare(a.userId, b.userId));
        return {
            recipients: sorted,
            excluded,
            revision: sha256(JSON.stringify(sorted.map(({ userId, email }) => [userId, email])))
        };
    }

    /**
     * The fixed list of groups. Requires `DIRECT_EMAIL_VIEW`.
     *
     * @param actor - The admin actor
     * @param ctx - Optional service context
     * @returns The groups, in the order the panel lists them
     */
    public async listSegments(
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DirectEmailSegmentList>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listSegments',
            input: { actor },
            schema: z.object({}),
            ctx,
            authorize: ({ actor: caller }) => checkCanViewDirectEmail(caller),
            execute: async () => ({ segments: [...DIRECT_EMAIL_SEGMENTS] })
        });
    }

    /**
     * How many people a group send would reach right now, a sample of them and how many each
     * reason leaves out. Requires `DIRECT_EMAIL_VIEW`.
     *
     * The sample is drawn by a hash of the group and the person: it looks random, and it does
     * not change on reload.
     *
     * @param actor - The admin actor
     * @param input.segment - Key of the group; an unknown one answers NOT_FOUND
     * @param ctx - Optional service context
     * @returns The preview, never the whole list
     */
    public async previewAudience(
        actor: Actor,
        input: z.input<typeof PreviewInputSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DirectEmailAudiencePreview>> {
        return this.runWithLoggingAndValidation({
            methodName: 'previewAudience',
            input: { actor, ...input },
            schema: PreviewInputSchema,
            ctx,
            authorize: ({ actor: caller }) => checkCanViewDirectEmail(caller),
            // The sample carries names and addresses: they stay out of the log.
            logOutput: ({ recipientCount, excluded }) => ({ recipientCount, excluded }),
            execute: async (validated, _actor, resolved) => {
                const key = DirectEmailSegmentKeySchema.safeParse(validated.segment);
                if (!key.success) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Direct email group not found.',
                        undefined,
                        'DIRECT_EMAIL_SEGMENT_NOT_FOUND'
                    );
                }
                const segment = key.data;
                const { recipients, excluded, revision } = await this.resolveAudience({
                    segment,
                    now: this.now(),
                    tx: resolved.tx
                });
                const sample = recipients
                    .map((recipient) => ({
                        ...recipient,
                        rank: sha256(`${segment}:${recipient.userId}`)
                    }))
                    .sort((a, b) => compare(a.rank, b.rank))
                    .slice(0, DIRECT_EMAIL_AUDIENCE_SAMPLE_SIZE);
                const names = await this.audienceModel.findNames({
                    userIds: sample.map(({ userId }) => userId),
                    tx: resolved.tx
                });
                return {
                    recipientCount: recipients.length,
                    sample: sample.map(({ userId, email }) => ({
                        name: names.get(userId) ?? null,
                        email
                    })),
                    excluded,
                    audienceRevision: revision
                };
            }
        });
    }
}
