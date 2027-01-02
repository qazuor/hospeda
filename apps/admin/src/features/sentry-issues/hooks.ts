import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

/** Supported application filters and their configured project slugs. */
export const sentryProjects = {
    api: 'hospeda-api',
    web: 'hospeda-web',
    admin: 'hospeda-admin'
} as const;
/** Validates the shareable application filter. */
export const sentryAppSchema = z.enum(['api', 'web', 'admin']);
/** Application filter in the route address. */
export type SentryApp = z.output<typeof sentryAppSchema>;

const count = z.number().int().nonnegative();
const issue = z.object({
    id: z.string(),
    title: z.string(),
    count,
    userCount: count,
    lastSeen: z.iso.datetime({ offset: true }),
    permalink: z.url().refine((value) => {
        const url = new URL(value);
        return (
            url.protocol === 'https:' &&
            (url.hostname === 'sentry.io' || url.hostname.endsWith('.sentry.io'))
        );
    }),
    project: z.object({ slug: z.string() })
});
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
    issues: z.array(issue),
    totals: z.array(z.object({ project: z.string(), open: count })),
    hasMore: z.boolean(),
    lastGood: z.object({ issues: z.array(issue), fetchedAt: z.iso.datetime() }).nullable()
});

/** Exhaustive reasons a provider snapshot can be unavailable. */
export type SentryUnavailableReason = NonNullable<
    z.output<typeof sentryIssuesStatusSchema>['reason']
>;

/** Loads the validated first page and any last good provider snapshot. */
export function useSentryIssues() {
    return useQuery({
        queryKey: ['system', 'sentry-issues'],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/system/sentry-issues',
                    schema: sentryIssuesStatusSchema,
                    signal
                })
            ).data
    });
}
