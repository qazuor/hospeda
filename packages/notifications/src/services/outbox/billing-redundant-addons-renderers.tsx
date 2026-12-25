import { z } from 'zod';
import { RedundantAddonsNotice } from '../../templates/billing/redundant-addons-notice.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** One pack the mail lists (HOS-3205). */
export interface RedundantAddonsMailItem {
    readonly addonSlug: string;
    readonly addonName: string;
    /** The listing the pack serves, or `null` when it serves none. */
    readonly listingName: string | null;
    readonly reason: 'PLAN_COVERS' | 'RUBRO_UNUSED';
}

/** Facts the API turns into localized copy. */
export interface RedundantAddonsMailCopyInput {
    readonly locale: 'es' | 'en' | 'pt';
    readonly items: readonly RedundantAddonsMailItem[];
}

/** Localized copy of the mail. */
export interface RedundantAddonsMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly intro: string;
    readonly items: readonly string[];
    readonly closing: string;
    readonly cta: string;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type RedundantAddonsMailCopyResolver = (
    input: RedundantAddonsMailCopyInput
) => RedundantAddonsMailCopy;

const payloadSchema = z.strictObject({
    locale: z.enum(['es', 'en', 'pt']),
    items: z
        .array(
            z.strictObject({
                addonSlug: z.string().min(1),
                addonName: z.string().min(1),
                listingName: z.string().min(1).nullable(),
                reason: z.enum(['PLAN_COVERS', 'RUBRO_UNUSED'])
            })
        )
        .min(1)
});

/** Renderer of `billing.redundant-addons-notice`. */
export function createBillingRedundantAddonsRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: RedundantAddonsMailCopyResolver;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        'billing.redundant-addons-notice': async ({ row }) => {
            const parsed = payloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid redundant add-ons payload');
            const copy = input.resolveCopy(parsed.data);
            return {
                subject: copy.subject,
                react: (
                    <RedundantAddonsNotice
                        {...copy}
                        baseUrl={input.siteUrl.replace(/\/$/, '')}
                        locale={parsed.data.locale}
                    />
                )
            };
        }
    };
}
