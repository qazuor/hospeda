import { PermissionEnum } from '@repo/schemas';
import { z } from 'zod';
import { SentryIssueSchema } from '../../../lib/sentry-issues.schema';
import { readCachedSentryIssues } from '../../../lib/sentry-issues-cache';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';

const sentryIssuesStatusSchema = z.object({
    state: z.enum(['ok', 'unavailable']),
    reason: z
        .enum([
            'not_configured',
            'unauthorized',
            'rate_limited',
            'timeout',
            'invalid_response',
            'error'
        ])
        .optional(),
    issues: z.array(SentryIssueSchema),
    totals: z.array(z.object({ project: z.string(), open: z.number().int().nonnegative() })),
    hasMore: z.boolean(),
    fetchedAt: z.iso.datetime(),
    lastGood: z
        .object({ issues: z.array(SentryIssueSchema), fetchedAt: z.iso.datetime() })
        .nullable()
});

/** Administrative read of open issues; provider failures are represented in the payload. */
export const adminSentryIssuesRoute = createAdminRoute({
    method: 'get',
    path: '/sentry-issues',
    summary: 'Get open Sentry issues (admin)',
    description:
        'Returns open issues last seen in the past seven days and per-project counts on the first page. With more results, counts are lower bounds.',
    tags: ['System'],
    requiredPermissions: [PermissionEnum.SYSTEM_MAINTENANCE_MODE],
    responseSchema: sentryIssuesStatusSchema,
    handler: () => readCachedSentryIssues(getClock().clock)
});
