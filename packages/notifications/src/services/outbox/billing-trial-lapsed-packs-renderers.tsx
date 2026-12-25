import { z } from 'zod';
import { TrialLapsedPacksCancelled } from '../../templates/billing/trial-lapsed-packs-cancelled.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** Facts the API turns into localized copy (HOS-3206). */
export interface TrialLapsedPacksMailCopyInput {
    readonly locale: 'es' | 'en' | 'pt';
    readonly vertical: string;
    /** The cancelled packs, in the order they were stored. */
    readonly packs: readonly { readonly addonSlug: string; readonly addonName: string }[];
}

/** Localized copy of the mail. */
export interface TrialLapsedPacksMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type TrialLapsedPacksMailCopyResolver = (
    input: TrialLapsedPacksMailCopyInput
) => TrialLapsedPacksMailCopy;

const payloadSchema = z.strictObject({
    locale: z.enum(['es', 'en', 'pt']),
    vertical: z.string().min(1),
    packs: z
        .array(
            z.strictObject({
                addonInstanceId: z.string().min(1),
                addonSlug: z.string().min(1),
                addonName: z.string().min(1)
            })
        )
        .min(1)
});

/** Renderer of `billing.trial-lapsed-packs-cancelled`. */
export function createBillingTrialLapsedPacksRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: TrialLapsedPacksMailCopyResolver;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        'billing.trial-lapsed-packs-cancelled': async ({ row }) => {
            const parsed = payloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid trial-lapsed packs payload');
            const { locale, vertical, packs } = parsed.data;
            const copy = input.resolveCopy({
                locale,
                vertical,
                packs: packs.map(({ addonSlug, addonName }) => ({ addonSlug, addonName }))
            });
            return {
                subject: copy.subject,
                react: (
                    <TrialLapsedPacksCancelled
                        {...copy}
                        baseUrl={input.siteUrl.replace(/\/$/, '')}
                        locale={locale}
                    />
                )
            };
        }
    };
}
