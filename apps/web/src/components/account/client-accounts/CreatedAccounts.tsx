/**
 * @file CreatedAccounts.tsx
 * @description The accounts created for a customer who has not claimed them yet
 * (HOS-354 §6.7): create one, prepare it, send the link and fix the email.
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
import { enterAccount } from '@/lib/act-as/act-as-actions';
import { accountAccessApi } from '@/lib/api/endpoints-account-access';
import type { ApiResult } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { CreateAccountDialog } from './CreateAccountDialog';
import { InviteDialog } from './InviteDialog';
import { useAccessList } from './use-access-list';

type UnclaimedItem = AccountAccessMineItem & {
    readonly unclaimed: NonNullable<AccountAccessMineItem['unclaimed']>;
};

type OpenDialog =
    | { readonly kind: 'create' }
    | { readonly kind: 'invite' | 'fixEmail'; readonly item: UnclaimedItem }
    | null;

const isUnclaimed = (item: AccountAccessMineItem): item is UnclaimedItem => item.unclaimed !== null;

const loadUnclaimed = async () => {
    const result = await accountAccessApi.mine();
    return result.ok
        ? { ...result, data: { ...result.data, items: result.data.items.filter(isUnclaimed) } }
        : result;
};

/** Props of {@link CreatedAccounts}. */
export interface CreatedAccountsProps {
    readonly locale: SupportedLocale;
}

/** The list and its three actions. */
export function CreatedAccounts({ locale }: CreatedAccountsProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const { state, reload } = useAccessList<UnclaimedItem>({ load: loadUnclaimed });
    const [dialog, setDialog] = useState<OpenDialog>(null);
    const [entering, setEntering] = useState<string | null>(null);

    const done = (key: 'create' | 'invite' | 'fixEmail') => {
        addToast({ type: 'success', message: t(`account.clientAccounts.${key}.done`) });
        reload();
    };
    const settle = (result: ApiResult<unknown>, key: 'create' | 'fixEmail'): string | null => {
        if (!result.ok) return translateApiError({ error: result.error, t });
        done(key);
        return null;
    };

    /** The account exists because of this operator, so the reason is always the same. */
    const enter = async (item: UnclaimedItem): Promise<void> => {
        setEntering(item.id);
        const error = await enterAccount({
            input: { grantId: item.id, reason: t('account.clientAccounts.create.enterReason') },
            locale
        });
        setEntering(null);
        if (error) addToast({ type: 'error', message: translateApiError({ error, t }) });
    };

    const row = (item: UnclaimedItem) => {
        const { invitedAt } = item.unclaimed;
        return (
            <ListRow
                key={item.id}
                title={item.name ?? item.email}
                description={item.name ? item.email : undefined}
                meta={
                    invitedAt
                        ? t('account.clientAccounts.invite.sentOn', undefined, {
                              date: formatDate({ date: invitedAt, locale })
                          })
                        : undefined
                }
                trailing={
                    <StatusPill tone={invitedAt ? 'info' : 'warning'}>
                        {t(`account.clientAccounts.created.${invitedAt ? 'invited' : 'preparing'}`)}
                    </StatusPill>
                }
                actions={[
                    <Button
                        key="enter"
                        size="sm"
                        loading={entering === item.id}
                        onClick={() => void enter(item)}
                    >
                        {t('account.clientAccounts.enter.action')}
                    </Button>,
                    <Button
                        key="invite"
                        size="sm"
                        variant="secondary"
                        onClick={() => setDialog({ kind: 'invite', item })}
                    >
                        {t('account.clientAccounts.invite.action')}
                    </Button>
                ]}
            />
        );
    };

    return (
        <Section
            title={t('account.clientAccounts.created.title')}
            description={t('account.clientAccounts.created.description')}
            helpId="section:accounts.created"
            actions={
                <Button onClick={() => setDialog({ kind: 'create' })}>
                    {t('account.clientAccounts.create.action')}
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
                        title={t('account.clientAccounts.created.empty')}
                    />
                )}
                locked={() => null}
                ready={({ items }) => (
                    <DataList label={t('account.clientAccounts.created.title')}>
                        {items.map(row)}
                    </DataList>
                )}
            />
            {dialog?.kind === 'create' && (
                <CreateAccountDialog
                    locale={locale}
                    onSubmit={async ({ name, email }) =>
                        settle(
                            await accountAccessApi.createAccount({
                                name,
                                email,
                                customerAsked: true
                            }),
                            'create'
                        )
                    }
                    onClose={() => setDialog(null)}
                />
            )}
            {dialog?.kind === 'fixEmail' && (
                <CreateAccountDialog
                    locale={locale}
                    currentEmail={dialog.item.email}
                    onSubmit={async ({ email }) =>
                        settle(
                            await accountAccessApi.changeEmail({
                                accountId: dialog.item.unclaimed.accountId,
                                email
                            }),
                            'fixEmail'
                        )
                    }
                    onClose={() => setDialog(null)}
                />
            )}
            {/* The email is fixed from here: this is where it is about to be used. */}
            {dialog?.kind === 'invite' && (
                <InviteDialog
                    locale={locale}
                    accountId={dialog.item.unclaimed.accountId}
                    email={dialog.item.email}
                    resend={dialog.item.unclaimed.invitedAt !== null}
                    onSent={() => done('invite')}
                    onFixEmail={() => setDialog({ kind: 'fixEmail', item: dialog.item })}
                    onClose={() => setDialog(null)}
                />
            )}
        </Section>
    );
}
