/**
 * @file PublishAgreementOutlet.client.tsx
 * @description Where a publish surface mounts the agreement response panel (HOS-4560). The panel
 * brings the payment form and the session client, so it loads only once a publish is refused.
 * The way back lives here, outside the lazy panel, so it is there from the first frame.
 */

import { type JSX, lazy, Suspense } from 'react';
import type { PublishAgreementResponseProps } from '@/components/account/agreements/PublishAgreementResponse.client';
import { Button } from '@/components/account/ui/Button';
import { createT } from '@/lib/i18n';

const LazyResponse = lazy(() =>
    import('@/components/account/agreements/PublishAgreementResponse.client').then((module) => ({
        default: module.PublishAgreementResponse
    }))
);

/**
 * Renders the response panel behind a loading line, with a button that leaves it.
 *
 * @param input - The panel's own props, plus `onClose`, which returns to the publish button.
 */
export function PublishAgreementOutlet({
    onClose,
    ...input
}: PublishAgreementResponseProps & { readonly onClose: () => void }): JSX.Element {
    const t = createT(input.locale);
    return (
        <>
            <Suspense fallback={<p role="status">{t('billing.agreements.link.loading')}</p>}>
                <LazyResponse {...input} />
            </Suspense>
            <Button
                variant="secondary"
                onClick={onClose}
            >
                {t('common.back', 'Volver')}
            </Button>
        </>
    );
}
