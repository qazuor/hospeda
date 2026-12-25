/**
 * @file MyAccesses.tsx
 * @description The accounts an operator can enter and what they asked for (HOS-354 §6.2).
 * A pending row never tells whether that email has an account.
 */

import type { AccountAccessMineItem } from '@repo/schemas';
import { useMemo, useState } from 'react';
import {
    AsyncRegion,
    Button,
    DataList,
    EmptyState,
    ErrorState,
    ListRow,
    Section,
    Skeleton,
    StatusPill
} from '@/components/account/ui';
import type { StatusTone } from '@/components/account/ui/status-tone';
import { enterAccount } from '@/lib/act-as/act-as-actions';
import { accountAccessApi } from '@/lib/api/endpoints-account-access';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { AccessFormDialog } from './AccessFormDialog';
import { useAccessList } from './use-access-list';

type RowStatus = 'active' | 'expired' | 'pending' | 'rejected' | 'revoked';

const TONES: Readonly<Record<RowStatus, StatusTone>> = {
    active: 'success',
    expired: 'neutral',
    pending: 'warning',
    rejected: 'danger',
    revoked: 'neutral'
};

function rowStatusOf(item: AccountAccessMineItem): RowStatus {
    if (item.canEnter) return 'active';
    if (item.status === 'APPROVED') return 'expired';
    if (item.status === 'PENDING') return 'pending';
    return item.status === 'REJECTED' ? 'rejected' : 'revoked';
}

const loadMine = () => accountAccessApi.mine();

/** Props of {@link MyAccesses}. */
export interface MyAccessesProps {
    readonly locale: SupportedLocale;
}

/** The operator's own list, with «Entrar» and «Pedir acceso». */
export function MyAccesses({ locale }: MyAccessesProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const { state, reload } = useAccessList({ load: loadMine });
    const [entering, setEntering] = useState<AccountAccessMineItem | null>(null);
    const [requesting, setRequesting] = useState(false);

    const row = (item: AccountAccessMineItem) => {
        const status = rowStatusOf(item);
        return (
            <ListRow
                key={item.id}
                title={item.name ?? item.email}
                description={item.name ? item.email : undefined}
                meta={
                    item.canEnter && item.expiresAt
                        ? t('account.clientAccounts.until', undefined, {
                              date: formatDate({ date: item.expiresAt, locale })
                          })
                        : undefined
                }
                trailing={
                    <StatusPill tone={TONES[status]}>
                        {t(`account.clientAccounts.status.${status}`)}
                    </StatusPill>
                }
                actions={
                    item.canEnter
                        ? [
                              <Button
                                  key="enter"
                                  size="sm"
                                  onClick={() => setEntering(item)}
                              >
                                  {t('account.clientAccounts.enter.action')}
                              </Button>
                          ]
                        : []
                }
            />
        );
    };

    return (
        <Section
            title={t('account.clientAccounts.mine.title')}
            description={t('account.clientAccounts.mine.description')}
            helpId="section:accounts.mine"
            actions={
                <Button
                    variant="secondary"
                    onClick={() => setRequesting(true)}
                >
                    {t('account.clientAccounts.request.action')}
                </Button>
            }
        >
            <AsyncRegion
                state={state}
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
                        title={t('account.clientAccounts.mine.emptyTitle')}
                        description={t('account.clientAccounts.mine.emptyText')}
                    />
                )}
                locked={() => null}
                ready={({ items }) => (
                    <DataList label={t('account.clientAccounts.mine.title')}>
                        {items.map(row)}
                    </DataList>
                )}
            />
            {entering && (
                <AccessFormDialog
                    locale={locale}
                    title={t('account.clientAccounts.enter.title', undefined, {
                        name: entering.name ?? entering.email
                    })}
                    description={t('account.clientAccounts.enter.description')}
                    submitLabel={t('account.clientAccounts.enter.action')}
                    fields={['reason']}
                    leavesPage
                    onSubmit={async ({ reason }) => {
                        const error = await enterAccount({
                            input: { grantId: entering.id, reason },
                            locale
                        });
                        return error ? translateApiError({ error, t }) : null;
                    }}
                    onClose={() => setEntering(null)}
                />
            )}
            {requesting && (
                <AccessFormDialog
                    locale={locale}
                    title={t('account.clientAccounts.request.title')}
                    description={t('account.clientAccounts.request.description')}
                    submitLabel={t('account.clientAccounts.request.submit')}
                    fields={['accountEmail', 'reason']}
                    onSubmit={async ({ accountEmail, reason }) => {
                        const result = await accountAccessApi.request({
                            email: accountEmail,
                            reason
                        });
                        if (!result.ok) return translateApiError({ error: result.error, t });
                        addToast({
                            type: 'success',
                            message: t('account.clientAccounts.request.sent')
                        });
                        reload();
                        return null;
                    }}
                    onClose={() => setRequesting(false)}
                />
            )}
        </Section>
    );
}
