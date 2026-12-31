/**
 * @file use-compose-size-report.ts
 * @description Attaches the SIZE of the draft, never its content, to any error
 * Sentry receives while the direct email compose screen is open (HOS-3960).
 *
 * The "too many updates" crash seen in production could not be reproduced. The
 * next report has to say how big the draft was without carrying the subject,
 * the text or an address.
 */

import type { TiptapDocument } from '@repo/utils';
import { useEffect, useMemo } from 'react';
import { setSentrySizes } from '@/lib/sentry';

/** Name of the Sentry context that holds the sizes. */
export const COMPOSE_SIZES_CONTEXT = 'direct_email_compose';

/**
 * Keeps the draft sizes on the Sentry scope and clears them on unmount. It holds
 * no state, so it never causes a render.
 *
 * @param input.subject - Current subject; only its length is reported.
 * @param input.bodyJson - Current body; only its serialized length is reported.
 * @param input.recipients - Current recipients; only how many is reported.
 */
export function useComposeSizeReport({
    subject,
    bodyJson,
    recipients
}: {
    readonly subject: string;
    readonly bodyJson: TiptapDocument | null;
    readonly recipients: ReadonlyArray<string>;
}): void {
    const subjectLength = subject.length;
    const recipientCount = recipients.length;
    const bodyLength = useMemo(() => (bodyJson ? JSON.stringify(bodyJson).length : 0), [bodyJson]);

    useEffect(() => {
        setSentrySizes({
            name: COMPOSE_SIZES_CONTEXT,
            sizes: { subjectLength, bodyLength, recipientCount }
        });
    }, [subjectLength, bodyLength, recipientCount]);

    useEffect(() => () => setSentrySizes({ name: COMPOSE_SIZES_CONTEXT, sizes: null }), []);
}
