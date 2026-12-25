/**
 * @file InviteDialog.tsx
 * @description «Avisar al cliente» (HOS-354 §6.7): chooses which listings go live when the
 * customer claims the account, and sends the link.
 */

import type { AccountDraftListings } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, CheckboxGroup, Dialog, Skeleton } from '@/components/account/ui';
import { accountAccessApi } from '@/lib/api/endpoints-account-access';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ClientAccounts.module.css';

/** Props of {@link InviteDialog}. Mount it only while it is open. */
export interface InviteDialogProps {
    readonly locale: SupportedLocale;
    readonly accountId: string;
    readonly email: string;
    /** A link was already sent, and this one replaces it. */
    readonly resend: boolean;
    /** Runs once the link was sent. */
    readonly onSent: () => void;
    /** Switches to fixing the address, which is where a mistake is noticed. */
    readonly onFixEmail: () => void;
    readonly onClose: () => void;
}

/** Lists the drafts of the account. Only a complete one can be chosen. */
export function InviteDialog({
    locale,
    accountId,
    email,
    resend,
    onSent,
    onFixEmail,
    onClose
}: InviteDialogProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [listings, setListings] = useState<AccountDraftListings['listings'] | null>(null);
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        void accountAccessApi.drafts({ accountId }).then((result) => {
            if (!active) return;
            if (!result.ok) {
                setError(translateApiError({ error: result.error, t }));
                return;
            }
            const drafts = result.data.listings;
            const ready = drafts.filter((listing) => listing.ready);
            const before = ready.filter((listing) => listing.chosen);
            setListings(drafts);
            setChosen(new Set((before.length > 0 ? before : ready).map(({ id }) => id)));
        });
        return () => {
            active = false;
        };
    }, [accountId, t]);

    const send = async (): Promise<void> => {
        if (!listings) return;
        setBusy(true);
        setError(null);
        const result = await accountAccessApi.invite({
            accountId,
            listings: listings
                .filter(({ id }) => chosen.has(id))
                .map(({ vertical, id }) => ({ vertical, id }))
        });
        setBusy(false);
        if (!result.ok) {
            setError(translateApiError({ error: result.error, t }));
            return;
        }
        onSent();
        onClose();
    };

    const toggle = (id: string, on: boolean) =>
        setChosen((current) => {
            const next = new Set(current);
            if (on) next.add(id);
            else next.delete(id);
            return next;
        });

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !busy) onClose();
            }}
            title={t('account.clientAccounts.invite.title')}
            description={t(
                resend
                    ? 'account.clientAccounts.invite.descriptionResend'
                    : 'account.clientAccounts.invite.description',
                undefined,
                { email }
            )}
            locale={locale}
            dismissible={!busy}
            footer={
                <>
                    <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={onClose}
                    >
                        {t('account.ui.cancel')}
                    </Button>
                    <Button
                        loading={busy}
                        disabled={!listings}
                        onClick={() => void send()}
                    >
                        {t('account.clientAccounts.invite.submit')}
                    </Button>
                </>
            }
        >
            <div className={styles.form}>
                <Button
                    variant="ghost"
                    size="sm"
                    className={styles.fixEmail}
                    disabled={busy}
                    onClick={onFixEmail}
                >
                    {t('account.clientAccounts.fixEmail.action')}
                </Button>
                {error && (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {error}
                    </Alert>
                )}
                {!listings && !error && (
                    <Skeleton
                        lines={2}
                        locale={locale}
                    />
                )}
                {listings?.length === 0 && <p>{t('account.clientAccounts.invite.empty')}</p>}
                {listings && listings.length > 0 && (
                    <CheckboxGroup
                        legend={t('account.clientAccounts.invite.listings')}
                        locale={locale}
                    >
                        {listings.map(({ id, name, ready }) => (
                            <Checkbox
                                key={id}
                                label={name}
                                description={
                                    ready
                                        ? undefined
                                        : t('account.clientAccounts.invite.incomplete')
                                }
                                checked={chosen.has(id)}
                                disabled={!ready || busy}
                                onChange={(event) => toggle(id, event.target.checked)}
                            />
                        ))}
                    </CheckboxGroup>
                )}
            </div>
        </Dialog>
    );
}
