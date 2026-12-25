/**
 * @file ManagedAccesses.tsx
 * @description What only a manager sees (HOS-354 §6.2): pending requests to decide, live
 * accesses to revoke, giving access without a request and entering any account by email.
 */

import type { AccountAccessManagedItem } from '@repo/schemas';
import { useCallback, useMemo, useState } from 'react';
import {
    AsyncRegion,
    Button,
    DataList,
    EmptyState,
    ErrorState,
    ListRow,
    Pagination,
    Section,
    Skeleton,
    StatusPill,
    useConfirm
} from '@/components/account/ui';
import { enterAccount } from '@/lib/act-as/act-as-actions';
import { accountAccessApi } from '@/lib/api/endpoints-account-access';
import type { ApiResult } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { AccessFormDialog } from './AccessFormDialog';
import styles from './ClientAccounts.module.css';
import { useAccessList } from './use-access-list';

type OpenForm =
    | { readonly kind: 'enter' }
    | { readonly kind: 'assign' }
    | { readonly kind: 'approve'; readonly item: AccountAccessManagedItem }
    | null;

/** Props of {@link ManagedAccesses}. */
export interface ManagedAccessesProps {
    readonly locale: SupportedLocale;
}

/** The manager's two lists and their actions. */
export function ManagedAccesses({ locale }: ManagedAccessesProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const { confirm: ask, confirmDialog } = useConfirm({ locale });
    const [form, setForm] = useState<OpenForm>(null);
    const [pendingPage, setPendingPage] = useState(1);
    const [livePage, setLivePage] = useState(1);
    const loadPending = useCallback(
        () => accountAccessApi.managed({ status: 'PENDING', page: pendingPage }),
        [pendingPage]
    );
    const loadLive = useCallback(
        () => accountAccessApi.managed({ status: 'APPROVED', page: livePage }),
        [livePage]
    );
    const pending = useAccessList({ load: loadPending });
    const live = useAccessList({ load: loadLive });

    /** Shows how a change ended and reloads both lists. Returns the error message, if any. */
    const settle = (result: ApiResult<unknown>, done: string): string | null => {
        if (!result.ok) return translateApiError({ error: result.error, t });
        addToast({ type: 'success', message: t(done) });
        pending.reload();
        live.reload();
        return null;
    };

    const askAndRun = async (
        item: AccountAccessManagedItem,
        action: 'reject' | 'revoke'
    ): Promise<void> => {
        const agreed = await ask({
            title: t(`account.clientAccounts.${action}.title`),
            description: t(`account.clientAccounts.${action}.description`, undefined, {
                operator: item.operatorName ?? item.operatorEmail,
                account: item.accountEmail
            }),
            confirmLabel: t(`account.clientAccounts.${action}.action`)
        });
        if (!agreed) return;
        const result = await accountAccessApi[action]({ id: item.id });
        const error = settle(result, `account.clientAccounts.${action}.done`);
        if (error) addToast({ type: 'error', message: error });
    };

    const row = (item: AccountAccessManagedItem) => {
        const isPending = item.status === 'PENDING';
        const notice = item.accountExists ? (item.accountIsStaff ? 'staff' : null) : 'noAccount';
        return (
            <ListRow
                key={item.id}
                title={t('account.clientAccounts.managed.pair', undefined, {
                    operator: item.operatorName ?? item.operatorEmail,
                    account: item.accountName ?? item.accountEmail
                })}
                description={
                    // Creating the account opens the access with an internal code as its reason.
                    item.origin === 'CREATED'
                        ? t('account.clientAccounts.managed.created')
                        : item.reason
                }
                wrapDescription
                meta={
                    item.expiresAt
                        ? t('account.clientAccounts.until', undefined, {
                              date: formatDate({ date: item.expiresAt, locale })
                          })
                        : formatDate({ date: item.decidedAt ?? item.createdAt, locale })
                }
                extra={`${item.operatorEmail} → ${item.accountEmail}`}
                trailing={
                    item.expired ? (
                        <StatusPill tone="neutral">
                            {t('account.clientAccounts.status.expired')}
                        </StatusPill>
                    ) : notice ? (
                        <StatusPill tone="warning">
                            {t(`account.clientAccounts.managed.${notice}`)}
                        </StatusPill>
                    ) : undefined
                }
                actions={
                    isPending
                        ? [
                              <Button
                                  key="approve"
                                  size="sm"
                                  disabled={notice !== null}
                                  onClick={() => setForm({ kind: 'approve', item })}
                              >
                                  {t('account.clientAccounts.approve.action')}
                              </Button>,
                              <Button
                                  key="reject"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => void askAndRun(item, 'reject')}
                              >
                                  {t('account.clientAccounts.reject.action')}
                              </Button>
                          ]
                        : [
                              <Button
                                  key="revoke"
                                  size="sm"
                                  variant="danger-ghost"
                                  onClick={() => void askAndRun(item, 'revoke')}
                              >
                                  {t('account.clientAccounts.revoke.action')}
                              </Button>
                          ]
                }
            />
        );
    };

    const list = (
        source: typeof pending,
        name: 'pending' | 'live',
        onPageChange: (page: number) => void
    ) => (
        <AsyncRegion
            state={source.state}
            loading={() => (
                <Skeleton
                    lines={3}
                    locale={locale}
                />
            )}
            error={({ retry }) => (
                <ErrorState
                    locale={locale}
                    onRetry={retry}
                />
            )}
            empty={() => (
                <EmptyState
                    variant="compact"
                    title={t(`account.clientAccounts.${name}.empty`)}
                />
            )}
            locked={() => null}
            ready={({ items, pagination }) => (
                <>
                    <DataList label={t(`account.clientAccounts.${name}.title`)}>
                        {items.map(row)}
                    </DataList>
                    {pagination.totalPages > 1 && (
                        <Pagination
                            page={pagination.page}
                            pageCount={pagination.totalPages}
                            onPageChange={onPageChange}
                            locale={locale}
                        />
                    )}
                </>
            )}
        />
    );

    return (
        <div className={styles.stack}>
            <Section
                title={t('account.clientAccounts.anyAccount.title')}
                description={t('account.clientAccounts.anyAccount.description')}
                helpId="section:accounts.any"
                actions={
                    <Button onClick={() => setForm({ kind: 'enter' })}>
                        {t('account.clientAccounts.anyAccount.action')}
                    </Button>
                }
            />
            <Section
                title={t('account.clientAccounts.pending.title')}
                helpId="section:accounts.pending"
            >
                {list(pending, 'pending', setPendingPage)}
            </Section>
            <Section
                title={t('account.clientAccounts.live.title')}
                helpId="section:accounts.live"
                actions={
                    <Button
                        variant="secondary"
                        onClick={() => setForm({ kind: 'assign' })}
                    >
                        {t('account.clientAccounts.assign.action')}
                    </Button>
                }
            >
                {list(live, 'live', setLivePage)}
            </Section>
            {form?.kind === 'enter' && (
                <AccessFormDialog
                    locale={locale}
                    title={t('account.clientAccounts.anyAccount.action')}
                    description={t('account.clientAccounts.enter.description')}
                    submitLabel={t('account.clientAccounts.enter.action')}
                    fields={['accountEmail', 'reason']}
                    leavesPage
                    onSubmit={async ({ accountEmail, reason }) => {
                        const error = await enterAccount({
                            input: { email: accountEmail, reason },
                            locale
                        });
                        return error ? translateApiError({ error, t }) : null;
                    }}
                    onClose={() => setForm(null)}
                />
            )}
            {form?.kind === 'assign' && (
                <AccessFormDialog
                    locale={locale}
                    title={t('account.clientAccounts.assign.title')}
                    description={t('account.clientAccounts.assign.description')}
                    submitLabel={t('account.clientAccounts.assign.submit')}
                    fields={['operatorEmail', 'accountEmail', 'reason', 'days']}
                    onSubmit={async (values) =>
                        settle(
                            await accountAccessApi.assign(values),
                            'account.clientAccounts.assign.done'
                        )
                    }
                    onClose={() => setForm(null)}
                />
            )}
            {form?.kind === 'approve' && (
                <AccessFormDialog
                    locale={locale}
                    title={t('account.clientAccounts.approve.title')}
                    description={t('account.clientAccounts.approve.description', undefined, {
                        operator: form.item.operatorName ?? form.item.operatorEmail,
                        account: form.item.accountEmail
                    })}
                    submitLabel={t('account.clientAccounts.approve.action')}
                    fields={['days']}
                    onSubmit={async ({ expiresInDays }) =>
                        settle(
                            await accountAccessApi.approve({ id: form.item.id, expiresInDays }),
                            'account.clientAccounts.approve.done'
                        )
                    }
                    onClose={() => setForm(null)}
                />
            )}
            {confirmDialog}
        </div>
    );
}
