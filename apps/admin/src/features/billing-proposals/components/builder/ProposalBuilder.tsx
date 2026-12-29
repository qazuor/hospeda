import {
    COMMERCIAL_PROPOSAL_DEFAULTS,
    type CommercialProposalDefaults,
    type CommercialProposalDetail,
    type CommercialProposalOptions
} from '@repo/schemas';
import { useRef, useState } from 'react';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { usePlatformSetting } from '@/hooks/use-platform-setting';
import { useTranslations } from '@/hooks/use-translations';
import { useProposalDetail, useProposalOptions } from '../../hooks';
import { isProposalGone } from '../../lib/proposal-errors';
import { ProposalBuilderEditor } from './ProposalBuilderEditor';

/** Loads the settings and catalog before initializing a new proposal or a saved draft. */
export function ProposalBuilder({ id }: { readonly id?: string }) {
    return id ? (
        <ExistingBuilder
            key={id}
            id={id}
        />
    ) : (
        <BuilderLoader />
    );
}

function ExistingBuilder({ id }: { readonly id: string }) {
    const query = useProposalDetail({ id });
    const opened = useRef(false);
    const { t } = useTranslations();
    if (query.isPending)
        return <p role="status">{t('admin-commercial-proposals.detail.loading')}</p>;
    if (!query.data || isProposalGone({ error: query.error }))
        return (
            <QueryErrorState
                error={query.error}
                onRetry={() => void query.refetch()}
            />
        );
    if (
        query.data.erasedAt ||
        (!opened.current && !query.data.versions.some((version) => version.status === 'DRAFT'))
    )
        return <p role="alert">{t('admin-commercial-proposals.errors.proposalNoDraft')}</p>;
    opened.current = true;
    return (
        <BuilderLoader
            detail={query.data}
            onReload={async () => (await query.refetch()).data}
        />
    );
}

function BuilderLoader({
    detail,
    onReload
}: {
    readonly detail?: CommercialProposalDetail;
    readonly onReload?: () => Promise<CommercialProposalDetail | undefined>;
}) {
    const settings = usePlatformSetting({ key: 'commercial.proposalDefaults' });
    // Only the editor's explicit language selection changes its catalog query.
    const [locale] = useState(
        () => detail?.versions.find((version) => version.status === 'DRAFT')?.locale ?? 'es'
    );
    const options = useProposalOptions({ locale });
    const initial = useRef<{
        options: CommercialProposalOptions;
        defaults: CommercialProposalDefaults;
    } | null>(null);
    const { t } = useTranslations();
    if (!initial.current && settings.data && options.data)
        initial.current = {
            options: options.data,
            defaults: settings.data.row?.value ?? COMMERCIAL_PROPOSAL_DEFAULTS
        };
    if (initial.current)
        return (
            <ProposalBuilderEditor
                detail={detail}
                {...initial.current}
                onReload={onReload}
            />
        );
    if (settings.isPending || options.isPending)
        return <p role="status">{t('admin-commercial-proposals.detail.loading')}</p>;
    return (
        <QueryErrorState
            error={settings.error ?? options.error}
            onRetry={() => {
                void settings.refetch();
                void options.refetch();
            }}
        />
    );
}
