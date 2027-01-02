/**
 * @file PublishAgreementOutlet.client.tsx
 * @description Where a publish surface mounts the agreement response panel (HOS-4560). The panel
 * brings the payment form and the session client, so it loads only once a publish is refused.
 */

import { type JSX, lazy, Suspense } from 'react';
import type { PublishAgreementResponseProps } from '@/components/account/agreements/PublishAgreementResponse.client';
import { createT } from '@/lib/i18n';

const LazyResponse = lazy(() =>
    import('@/components/account/agreements/PublishAgreementResponse.client').then((module) => ({
        default: module.PublishAgreementResponse
    }))
);

/**
 * Renders the response panel behind a loading line.
 *
 * @param input - The panel's own props.
 */
export function PublishAgreementOutlet(input: PublishAgreementResponseProps): JSX.Element {
    const t = createT(input.locale);
    return (
        <Suspense fallback={<p role="status">{t('billing.agreements.link.loading')}</p>}>
            <LazyResponse {...input} />
        </Suspense>
    );
}
