import { z } from 'zod';

/**
 * What the admin panel reads of one open Sentry issue (HOS-3798, AC-F7b-6.1).
 * Only these fields; everything else the API sends is dropped, and no field of
 * a credential shape ever exists here.
 */
export const SentryIssueSchema = z.object({
    id: z.string().min(1),
    shortId: z.string().min(1),
    title: z.string().min(1),
    /** The API sends it nullable for issues without a location; null keeps the issue. */
    culprit: z.string().nullish(),
    level: z.string(),
    /** The API sends counts as text; they become numbers here, or the shape fails. */
    count: z
        .union([z.number().int(), z.string().regex(/^-?\d+$/)])
        .transform((value) => Number(value)),
    userCount: z
        .union([z.number().int(), z.string().regex(/^-?\d+$/)])
        .transform((value) => Number(value)),
    firstSeen: z.string().min(1),
    lastSeen: z.string().min(1),
    /** Only an https permalink of a sentry.io domain is accepted. */
    permalink: z
        .string()
        .url()
        .refine((value) => {
            try {
                const url = new URL(value);
                return (
                    url.protocol === 'https:' &&
                    (url.hostname === 'sentry.io' || url.hostname.endsWith('.sentry.io'))
                );
            } catch {
                return false;
            }
        }),
    project: z.object({ slug: z.string().min(1) })
});

/** One open Sentry issue, in the shape the panel reads. */
export type SentryIssue = z.output<typeof SentryIssueSchema>;

/** The body of `GET /organizations/{org}/issues/`. */
export const SentryIssuesResponseSchema = z.array(SentryIssueSchema);
