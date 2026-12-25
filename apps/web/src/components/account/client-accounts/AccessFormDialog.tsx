/**
 * @file AccessFormDialog.tsx
 * @description The one form behind every access action (HOS-354 §8): ask for access,
 * enter, assign and approve only differ in the fields they show.
 */

import { ACCOUNT_ACCESS_MAX_DAYS } from '@repo/schemas';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { Alert, Button, Dialog, Field, Textarea, TextInput } from '@/components/account/ui';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ClientAccounts.module.css';

/** Shortest reason the API accepts. */
const MIN_REASON = 5;
const MAX_REASON = 500;

/** Fields a form can show, in this order. */
export type AccessField = 'operatorEmail' | 'accountEmail' | 'reason' | 'days';

/** What the person typed. Fields that are not shown stay empty. */
export interface AccessFormValues {
    readonly operatorEmail: string;
    readonly accountEmail: string;
    readonly reason: string;
    /** `null` keeps the access until somebody revokes it. */
    readonly expiresInDays: number | null;
}

/** Props of {@link AccessFormDialog}. Mount it only while it is open. */
export interface AccessFormDialogProps {
    readonly locale: SupportedLocale;
    readonly title: string;
    readonly description: string;
    readonly submitLabel: string;
    readonly fields: readonly AccessField[];
    /** Runs the action. Resolves with the message to show, or `null` when it worked. */
    readonly onSubmit: (values: AccessFormValues) => Promise<string | null>;
    /**
     * The action loads another page when it works. The dialog then stays open and busy:
     * closing it walks the history back (`lib/dialog-history`), which cancels that load.
     */
    readonly leavesPage?: boolean;
    readonly onClose: () => void;
}

/** A dialog with a native form. It stays open, with the message, when the action fails. */
export function AccessFormDialog({
    locale,
    title,
    description,
    submitLabel,
    fields,
    onSubmit,
    leavesPage = false,
    onClose
}: AccessFormDialogProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const formId = useId();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const read = (name: AccessField): string => String(data.get(name) ?? '').trim();
        if (fields.includes('reason') && read('reason').length < MIN_REASON) {
            setError(t('account.clientAccounts.form.reasonShort'));
            return;
        }
        setBusy(true);
        setError(null);
        const message = await onSubmit({
            operatorEmail: read('operatorEmail'),
            accountEmail: read('accountEmail'),
            reason: read('reason'),
            expiresInDays: read('days') ? Number(read('days')) : null
        });
        if (!message && leavesPage) return;
        setBusy(false);
        if (message) setError(message);
        else onClose();
    };

    const email = (name: 'operatorEmail' | 'accountEmail') => (
        <Field
            label={t(`account.clientAccounts.form.${name}`)}
            locale={locale}
            required
        >
            <TextInput
                name={name}
                type="email"
                autoComplete="off"
                maxLength={255}
                required
            />
        </Field>
    );

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !busy) onClose();
            }}
            title={title}
            description={description}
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
                        {submitLabel}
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
                {fields.includes('operatorEmail') && email('operatorEmail')}
                {fields.includes('accountEmail') && email('accountEmail')}
                {fields.includes('reason') && (
                    <Field
                        label={t('account.clientAccounts.form.reason')}
                        hint={t('account.clientAccounts.form.reasonHint')}
                        locale={locale}
                        required
                    >
                        <Textarea
                            name="reason"
                            rows={3}
                            limit={MAX_REASON}
                            locale={locale}
                            required
                        />
                    </Field>
                )}
                {fields.includes('days') && (
                    <Field
                        label={t('account.clientAccounts.form.days')}
                        hint={t('account.clientAccounts.form.daysHint')}
                        locale={locale}
                        optional
                    >
                        <TextInput
                            name="days"
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={ACCOUNT_ACCESS_MAX_DAYS}
                        />
                    </Field>
                )}
            </form>
        </Dialog>
    );
}
