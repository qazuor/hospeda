/**
 * @file CreateAccountDialog.tsx
 * @description Creates an account for a customer, or fixes the email of one nobody claimed
 * (HOS-354 §6.7).
 */

import { type FormEvent, useId, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, Dialog, Field, TextInput } from '@/components/account/ui';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ClientAccounts.module.css';

/** What the operator typed. */
export interface ClientAccountValues {
    readonly name: string;
    readonly email: string;
}

/** Props of {@link CreateAccountDialog}. Mount it only while it is open. */
export interface CreateAccountDialogProps {
    readonly locale: SupportedLocale;
    /** Current email, to fix it; without it the dialog creates an account. */
    readonly currentEmail?: string;
    /** Resolves with the message to show, or `null` when it worked. */
    readonly onSubmit: (values: ClientAccountValues) => Promise<string | null>;
    readonly onClose: () => void;
}

/** A dialog with a native form. It stays open, with the message, when the action fails. */
export function CreateAccountDialog({
    locale,
    currentEmail,
    onSubmit,
    onClose
}: CreateAccountDialogProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const formId = useId();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const creates = currentEmail === undefined;
    const copy = creates ? 'create' : 'fixEmail';

    const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setBusy(true);
        setError(null);
        const message = await onSubmit({
            name: String(data.get('name') ?? '').trim(),
            email: String(data.get('email') ?? '').trim()
        });
        setBusy(false);
        if (message) setError(message);
        else onClose();
    };

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !busy) onClose();
            }}
            title={t(`account.clientAccounts.${copy}.title`)}
            description={t(`account.clientAccounts.${copy}.description`)}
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
                        type="submit"
                        form={formId}
                        loading={busy}
                    >
                        {t(`account.clientAccounts.${copy}.submit`)}
                    </Button>
                </>
            }
        >
            <form
                id={formId}
                className={styles.form}
                onSubmit={(event) => void submit(event)}
            >
                {error && (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {error}
                    </Alert>
                )}
                {creates && (
                    <Field
                        label={t('account.clientAccounts.create.name')}
                        locale={locale}
                        required
                    >
                        <TextInput
                            name="name"
                            autoComplete="off"
                            minLength={2}
                            maxLength={100}
                            required
                        />
                    </Field>
                )}
                <Field
                    label={t('account.clientAccounts.create.email')}
                    hint={t('account.clientAccounts.create.emailHint')}
                    locale={locale}
                    required
                >
                    <TextInput
                        name="email"
                        type="email"
                        autoComplete="off"
                        maxLength={255}
                        defaultValue={currentEmail}
                        required
                    />
                </Field>
                {creates && (
                    <Checkbox
                        name="customerAsked"
                        label={t('account.clientAccounts.create.asked')}
                        required
                    />
                )}
            </form>
        </Dialog>
    );
}
