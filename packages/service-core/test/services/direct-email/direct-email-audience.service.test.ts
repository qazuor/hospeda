/**
 * HOS-3820 (AC-F7b-16.1, 16.2, 16.7): who a group send reaches, over fake reads. The reads
 * themselves are proved against PostgreSQL in
 * `test/integration/services/direct-email-audience.integration.test.ts`.
 */
import type { DirectEmailAudienceCandidate } from '@repo/db';
import {
    DIRECT_EMAIL_SEGMENTS,
    DirectEmailAudiencePreviewSchema,
    DirectEmailExclusionReasonSchema,
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { DirectEmailAudienceService } from '../../../src/services/direct-email/direct-email-audience.service.js';
import type { Actor } from '../../../src/types/index.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const SEGMENT = 'accommodation_published';

const buildActor = (permissions: PermissionEnum[]): Actor => ({
    id: '11111111-1111-4111-8111-111111111111',
    roles: [RoleEnum.ADMIN],
    permissions
});
const VIEWER = buildActor([PermissionEnum.DIRECT_EMAIL_VIEW]);

const person = (
    n: number,
    overrides: Partial<DirectEmailAudienceCandidate> = {}
): DirectEmailAudienceCandidate => ({
    userId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    email: `p${n}@example.com`,
    deleted: false,
    banned: false,
    internal: false,
    verified: true,
    optedOut: false,
    bounced: false,
    recentlyMailed: false,
    ...overrides
});

function build(input: {
    readonly candidates: readonly DirectEmailAudienceCandidate[];
    readonly bouncedFingerprints?: readonly string[];
}) {
    const segmentModel = {
        findUserIds: vi.fn(async () => input.candidates.map(({ userId }) => userId))
    };
    const audienceModel = {
        findCandidates: vi.fn(async () => input.candidates),
        findBouncedFingerprints: vi.fn(async () => new Set(input.bouncedFingerprints ?? [])),
        findNames: vi.fn(
            async ({ userIds }: { userIds: readonly string[] }) =>
                new Map(userIds.map((id) => [id, `Name ${Number(id.slice(-4))}`]))
        )
    };
    const service = new DirectEmailAudienceService(
        {},
        {
            fingerprintAddress: ({ address }) => `fp:${address}`,
            now: () => NOW,
            segmentModel: segmentModel as never,
            audienceModel: audienceModel as never
        }
    );
    return { service, segmentModel, audienceModel };
}

const resolve = (candidates: readonly DirectEmailAudienceCandidate[]) =>
    build({ candidates }).service.resolveAudience({ segment: SEGMENT, now: NOW });

const nobodyExcluded = Object.fromEntries(
    DirectEmailExclusionReasonSchema.options.map((reason) => [reason, 0])
);

/** What makes each reason apply to one person, in the order the rules are checked. */
const CAUSES = [
    ['deleted', { deleted: true }],
    ['banned', { banned: true }],
    ['internal', { internal: true }],
    ['unverified', { verified: false }],
    ['opted_out', { optedOut: true }],
    ['bounced', { bounced: true }],
    ['recently_mailed', { recentlyMailed: true }]
] as const;

describe('DirectEmailAudienceService.resolveAudience', () => {
    it('reaches everybody nothing leaves out', async () => {
        const audience = await resolve([person(1), person(2)]);

        expect(audience.recipients).toEqual([
            { userId: person(1).userId, email: 'p1@example.com' },
            { userId: person(2).userId, email: 'p2@example.com' }
        ]);
        expect(audience.excluded).toEqual(nobodyExcluded);
    });

    it.each(CAUSES)('leaves out and counts %s', async (reason, cause) => {
        const audience = await resolve([person(1), person(2, cause)]);

        expect(audience.recipients.map(({ email }) => email)).toEqual(['p1@example.com']);
        expect(audience.excluded).toEqual({ ...nobodyExcluded, [reason]: 1 });
    });

    it.each(
        CAUSES.map(([reason], index) => [reason, index] as const)
    )('counts a person once, under %s, when every later reason applies too', async (reason, index) => {
        const all = Object.assign({}, ...CAUSES.slice(index).map(([, cause]) => cause));
        // The address is also taken by an earlier person.
        const audience = await resolve([person(1), person(2, { ...all, email: 'p1@example.com' })]);

        expect(audience.excluded).toEqual({ ...nobodyExcluded, [reason]: 1 });
    });

    it('leaves out an address that bounced on an account that closed since', async () => {
        const { service, audienceModel } = build({
            candidates: [person(1), person(2)],
            bouncedFingerprints: ['fp:p2@example.com']
        });

        const audience = await service.resolveAudience({ segment: SEGMENT, now: NOW });

        expect(audienceModel.findBouncedFingerprints).toHaveBeenCalledWith(
            expect.objectContaining({ fingerprints: ['fp:p1@example.com', 'fp:p2@example.com'] })
        );
        expect(audience.excluded).toEqual({ ...nobodyExcluded, bounced: 1 });
    });

    it('writes once to a repeated address, and an excluded person does not take it', async () => {
        const audience = await resolve([
            person(1, { email: 'same@example.com', banned: true }),
            person(2, { email: 'same@example.com' }),
            person(3, { email: 'same@example.com' })
        ]);

        expect(audience.recipients).toEqual([
            { userId: person(2).userId, email: 'same@example.com' }
        ]);
        expect(audience.excluded).toEqual({ ...nobodyExcluded, banned: 1, duplicate_address: 1 });
    });

    it('changes the revision when one person replaces another, or an address changes', async () => {
        const base = await resolve([person(1), person(2)]);
        const replaced = await resolve([person(1), person(3)]);
        const moved = await resolve([person(1), person(2, { email: 'new@example.com' })]);

        expect(replaced.recipients).toHaveLength(base.recipients.length);
        expect(new Set([base.revision, replaced.revision, moved.revision]).size).toBe(3);
    });

    it('keeps the revision whatever the order of the reads or who is excluded', async () => {
        const base = await resolve([person(1), person(2)]);

        expect((await resolve([person(2), person(1)])).revision).toBe(base.revision);
        expect((await resolve([person(1), person(2), person(3, { banned: true })])).revision).toBe(
            base.revision
        );
    });
});

describe('DirectEmailAudienceService.previewAudience', () => {
    it('answers the same audience as the send, with at most 10 people', async () => {
        const candidates = [
            ...Array.from({ length: 25 }, (_, i) => person(i + 1)),
            person(26, { optedOut: true })
        ];
        const { service, audienceModel } = build({ candidates });

        const { data } = await service.previewAudience(VIEWER, { segment: SEGMENT });
        const audience = await service.resolveAudience({ segment: SEGMENT, now: NOW });

        expect(DirectEmailAudiencePreviewSchema.strict().safeParse(data).success).toBe(true);
        expect(data?.recipientCount).toBe(25);
        expect(data?.audienceRevision).toBe(audience.revision);
        expect(data?.excluded).toEqual({ ...nobodyExcluded, opted_out: 1 });
        expect(data?.sample).toHaveLength(10);
        for (const { name, email } of data?.sample ?? []) {
            expect(email).toBe(`p${name?.replace('Name ', '')}@example.com`);
        }
        expect(audienceModel.findNames.mock.calls[0]?.[0].userIds).toHaveLength(10);
    });

    it('shows the same people on every load, not simply the first ones, and others per group', async () => {
        const candidates = Array.from({ length: 40 }, (_, i) => person(i + 1));
        const sampleOf = async (segment: string) =>
            (
                await build({ candidates }).service.previewAudience(VIEWER, { segment })
            ).data?.sample.map(({ email }) => email);

        const sample = await sampleOf(SEGMENT);

        expect(await sampleOf(SEGMENT)).toEqual(sample);
        expect(sample).not.toEqual(candidates.slice(0, 10).map(({ email }) => email));
        expect(await sampleOf('venue_published')).not.toEqual(sample);
    });

    it('answers NOT_FOUND for an unknown group without reading anybody', async () => {
        const { service, segmentModel } = build({ candidates: [] });

        const result = await service.previewAudience(VIEWER, { segment: 'everybody' });

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.error?.reason).toBe('DIRECT_EMAIL_SEGMENT_NOT_FOUND');
        expect(segmentModel.findUserIds).not.toHaveBeenCalled();
    });

    it('requires DIRECT_EMAIL_VIEW for both reads', async () => {
        const { service, segmentModel } = build({ candidates: [person(1)] });
        const sender = buildActor([PermissionEnum.DIRECT_EMAIL_SEND]);

        const preview = await service.previewAudience(sender, { segment: SEGMENT });
        const list = await service.listSegments(sender);

        expect(preview.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(list.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(segmentModel.findUserIds).not.toHaveBeenCalled();
    });

    it('keeps names and addresses out of the log', async () => {
        const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
        setLogger(logger as never);
        try {
            const { service } = build({ candidates: [person(1)] });
            await service.previewAudience(VIEWER, { segment: SEGMENT });
        } finally {
            setLogger(serviceLogger);
        }

        const logged = JSON.stringify(Object.values(logger).map((fn) => fn.mock.calls));
        expect(logged).toContain('recipientCount');
        expect(logged).not.toContain('p1@example.com');
        expect(logged).not.toContain('Name 1');
    });
});

describe('DirectEmailAudienceService.listSegments', () => {
    it('answers the fixed catalogue', async () => {
        const { data } = await build({ candidates: [] }).service.listSegments(VIEWER);
        expect(data).toEqual({ segments: DIRECT_EMAIL_SEGMENTS });
    });
});
