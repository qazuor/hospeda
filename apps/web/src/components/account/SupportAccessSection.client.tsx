/**
 * @file SupportAccessSection.client.tsx
 * @description «Accesos de soporte» in the preferences of a customer (HOS-354 §6.6): when
 * somebody from Hospeda was in their account, for how long and what they changed, plus the
 * way to take a live access away. It never names the operator nor the reason.
 *
 * It renders nothing for an account nobody can enter and nobody ever entered.
 *
 * Hydration: `client:idle`. It renders nothing at first, so `client:visible` would never fire.
 */

import type { AccountAccessHistory } from '@repo/schemas';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Button,
    DataList,
    ErrorState,
    ListRow,
    Pagination,
    Section,
    useConfirm
} from '@/components/account/ui';
import { ActAsBlocked } from '@/components/shared/act-as/ActAsBlocked.client';
import { accountAccessApi } from '@/lib/api/endpoints-account-access';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';

/** Page size of the endpoint. */
const PAGE_SIZE = 20;

/** Props of {@link SupportAccessSection}. */
export interface SupportAccessSectionProps {
    readonly locale: SupportedLocale;
}

const minutesBetween = (from: Date | string, to: Date | string): number =>
    Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000));

/** The customer's view of the accesses to their account. */
export function SupportAccessSection({ locale }: SupportAccessSectionProps) {
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    const { confirm: ask, confirmDialog } = useConfirm({ locale });
    const [page, setPage] = useState(1);
    const [data, setData] = useState<AccountAccessHistory | null>(null);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async () => {
        const result = await accountAccessApi.history({ page });
        setFailed(!result.ok);
        if (result.ok) setData(result.data);
    }, [page]);

    useEffect(() => {
        void load();
    }, [load]);

    if (!data && !failed) return null;
    if (data && data.grants.length === 0 && data.totalSessions === 0) return null;

    const revoke = async (id: string): Promise<void> => {
        const agreed = await ask({
            title: t('account.supportAccess.revoke.title'),
            description: t('account.supportAccess.revoke.description'),
            confirmLabel: t('account.supportAccess.revoke.action')
        });
        if (!agreed) return;
        const result = await accountAccessApi.revokeOwn({ id });
        if (result.ok) {
            addToast({ type: 'success', message: t('account.supportAccess.revoke.done') });
            await load();
        } else {
            addToast({ type: 'error', message: translateApiError({ error: result.error, t }) });
        }
    };

    const dateTime = (date: Date | string): string =>
        formatDate({ date, locale, options: { dateStyle: 'medium', timeStyle: 'short' } });

    return (
        <Section
            title={t('account.supportAccess.title')}
            description={t('account.supportAccess.description')}
            helpId="section:preferences.support-access"
        >
            {data ? (
                <>
                    {data.grants.length > 0 && (
                        <ActAsBlocked locale={locale}>
                            <DataList label={t('account.supportAccess.live')}>
                                {data.grants.map((grant) => (
                                    <ListRow
                                        key={grant.id}
                                        title={t('account.supportAccess.canEnter')}
                                        meta={
                                            grant.expiresAt
                                                ? t('account.supportAccess.until', undefined, {
                                                      date: formatDate({
                                                          date: grant.expiresAt,
                                                          locale
                                                      })
                                                  })
                                                : t('account.supportAccess.since', undefined, {
                                                      date: formatDate({
                                                          date: grant.since,
                                                          locale
                                                      })
                                                  })
                                        }
                                        actions={[
                                            <Button
                                                key="revoke"
                                                size="sm"
                                                variant="danger-ghost"
                                                onClick={() => void revoke(grant.id)}
                                            >
                                                {t('account.supportAccess.revoke.action')}
                                            </Button>
                                        ]}
                                    />
                                ))}
                            </DataList>
                        </ActAsBlocked>
                    )}
                    {data.sessions.length > 0 && (
                        <DataList label={t('account.supportAccess.history')}>
                            {data.sessions.map((session) => (
                                <ListRow
                                    key={String(session.startedAt)}
                                    title={dateTime(session.startedAt)}
                                    meta={tPlural(
                                        'account.supportAccess.duration',
                                        minutesBetween(session.startedAt, session.endedAt)
                                    )}
                                    description={
                                        session.areas.length > 0
                                            ? t('account.supportAccess.changed', undefined, {
                                                  areas: session.areas
                                                      .map((area) =>
                                                          t(`account.supportAccess.areas.${area}`)
                                                      )
                                                      .join(', ')
                                              })
                                            : t('account.supportAccess.onlyLooked')
                                    }
                                    wrapDescription
                                />
                            ))}
                        </DataList>
                    )}
                    {data.totalSessions > PAGE_SIZE && (
                        <Pagination
                            page={page}
                            pageCount={Math.ceil(data.totalSessions / PAGE_SIZE)}
                            onPageChange={setPage}
                            locale={locale}
                        />
                    )}
                </>
            ) : (
                <ErrorState
                    locale={locale}
                    onRetry={load}
                />
            )}
            {confirmDialog}
        </Section>
    );
}
