import type { CommercialProposalEmailPreviewInput } from '@repo/schemas';
import { useEffect } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { useProposalEmailPreview } from '../../hooks/use-proposal-email-preview';
import { getProposalErrorKey, isProposalGone } from '../../lib/proposal-errors';

/** Server-rendered email in an isolated, scriptless preview. */
export function ProposalEmailPreview({
    id,
    versionNumber,
    body,
    onGone
}: {
    readonly id: string;
    readonly versionNumber: number;
    readonly body: CommercialProposalEmailPreviewInput;
    readonly onGone: () => void;
}) {
    const { t } = useTranslations();
    const query = useProposalEmailPreview({ id, versionNumber, body });
    useEffect(() => {
        if (isProposalGone({ error: query.error })) onGone();
    }, [query.error, onGone]);
    if (query.isError) return <p role="alert">{t(getProposalErrorKey({ error: query.error }))}</p>;
    if (!query.data)
        return <p role="status">{t('admin-commercial-proposals.send.previewLoading')}</p>;
    return (
        <iframe
            title={t('admin-commercial-proposals.send.preview')}
            srcDoc={query.data.html}
            sandbox=""
            className="h-96 w-full rounded-md border bg-white"
        />
    );
}
