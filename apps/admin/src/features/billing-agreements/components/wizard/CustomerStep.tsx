import {
    AccountAccessEmailSchema,
    type AdminAgreementEligibilityResponse,
    AgreementCreateRequestSchema,
    type AgreementCustomerLookupResponse,
    AgreementCustomerSchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import type { SelectOption } from '@/components/entity-form/types/field-config.types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import type { AgreementWizardDraft } from '../../lib/agreement-wizard-draft';
import { AgreementBlockingList } from '../AgreementBlockingList';

/** Customer selection uses read-only ports supplied by the wizard container. */
export function CustomerStep({
    draft,
    actorId,
    searchUsers,
    lookup,
    readEligibility,
    onChange,
    onNext,
    onDirty
}: {
    readonly draft: AgreementWizardDraft;
    readonly actorId: string;
    readonly searchUsers: (query: string) => Promise<SelectOption[]>;
    readonly lookup: (input: { email: string }) => Promise<AgreementCustomerLookupResponse>;
    readonly readEligibility: (userId: string) => Promise<AdminAgreementEligibilityResponse>;
    readonly onChange: (
        patch: Partial<AgreementWizardDraft>,
        eligibility?: AdminAgreementEligibilityResponse | null
    ) => void;
    readonly onNext: () => void;
    readonly onDirty: () => void;
}) {
    const { t } = useTranslations();
    const [query, setQuery] = useState('');
    const [options, setOptions] = useState<SelectOption[]>([]);
    const [match, setMatch] = useState<AgreementCustomerLookupResponse>();
    const [email, setEmail] = useState(draft.customer?.kind === 'NEW' ? draft.customer.email : '');
    const [eligibility, setEligibility] = useState<AdminAgreementEligibilityResponse>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const generation = useRef(0);
    const form = useForm({
        defaultValues: {
            name: draft.customer?.kind === 'NEW' ? draft.customer.name : '',
            customerAsked: draft.customer?.kind === 'NEW',
            tradeName: draft.tradeName,
            internalNotes: draft.internalNotes
        },
        onSubmit: ({ value }) => {
            const customer = AgreementCustomerSchema.safeParse(
                email
                    ? { kind: 'NEW', email, name: value.name, customerAsked: value.customerAsked }
                    : draft.customer
            );
            const tradeName = AgreementCreateRequestSchema.shape.tradeName.safeParse(
                value.tradeName
            );
            const notes = AgreementCreateRequestSchema.shape.internalNotes.safeParse(
                value.internalNotes
            );
            if (!customer.success || !tradeName.success || !notes.success || busy || error) return;
            onChange({
                customer: customer.data,
                tradeName: tradeName.data,
                internalNotes: notes.data
            });
            onNext();
        }
    });
    const select = async (userId: string) => {
        if (userId === actorId) {
            setError(t('admin-billing.agreements.reasons.ADMINISTRATIVE_ACTION_FORBIDDEN'));
            return;
        }
        const request = ++generation.current;
        setBusy(true);
        setError('');
        try {
            const result = await readEligibility(userId);
            if (request !== generation.current) return;
            setEligibility(result);
            setEmail('');
            onChange({ customer: { kind: 'EXISTING', userId } }, result);
        } catch (cause) {
            if (request === generation.current)
                setError(agreementErrorMessage({ error: cause, t }));
        } finally {
            if (request === generation.current) setBusy(false);
        }
    };
    const search = async () => {
        const request = ++generation.current;
        setBusy(true);
        setError('');
        setMatch(undefined);
        setOptions([]);
        setEligibility(undefined);
        setEmail('');
        onChange({ customer: null }, null);
        try {
            if (query.includes('@')) {
                const parsed = AccountAccessEmailSchema.safeParse(query);
                if (!parsed.success) {
                    setError(t('admin-billing.agreements.wizard.invalidCustomer'));
                    return;
                }
                const result = await lookup({ email: parsed.data });
                if (request !== generation.current) return;
                setMatch(result);
                if (!result.found) setEmail(parsed.data);
            } else {
                const result = await searchUsers(query.trim());
                if (request === generation.current) setOptions(result);
            }
        } catch (cause) {
            if (request === generation.current)
                setError(agreementErrorMessage({ error: cause, t }));
        } finally {
            if (request === generation.current) setBusy(false);
        }
    };
    return (
        <form
            className="space-y-4"
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
        >
            <Label htmlFor="agreement-customer-search">
                {t('admin-billing.agreements.wizard.customerSearch')}
            </Label>
            <Input
                id="agreement-customer-search"
                value={query}
                onChange={(event) => {
                    ++generation.current;
                    setBusy(false);
                    setQuery(event.target.value);
                    setMatch(undefined);
                    setOptions([]);
                    setEmail('');
                    setEligibility(undefined);
                    setError('');
                    onChange({ customer: null }, null);
                    onDirty();
                }}
            />
            <Button
                type="button"
                disabled={busy || !query.trim()}
                onClick={() => void search()}
            >
                {t('admin-billing.agreements.list.search')}
            </Button>
            {busy && <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>}
            {error && <p role="alert">{error}</p>}
            {match?.found && (
                <div>
                    <p>{match.displayName}</p>
                    {!match.claimed && <p>{t('admin-billing.agreements.customer.notActivated')}</p>}
                    {!match.available && (
                        <p role="alert">
                            {t('admin-billing.agreements.reasons.AGREEMENT_CUSTOMER_UNAVAILABLE')}
                        </p>
                    )}
                    <Button
                        type="button"
                        disabled={busy || !match.available || match.userId === actorId}
                        aria-pressed={
                            draft.customer?.kind === 'EXISTING' &&
                            draft.customer.userId === match.userId
                        }
                        onClick={() => void select(match.userId)}
                    >
                        {t('admin-billing.agreements.customer.useExisting')}
                    </Button>
                    {match.userId === actorId && (
                        <p role="alert">
                            {t('admin-billing.agreements.reasons.ADMINISTRATIVE_ACTION_FORBIDDEN')}
                        </p>
                    )}
                </div>
            )}
            {options.map((option) => (
                <Button
                    key={option.value}
                    type="button"
                    disabled={busy}
                    aria-pressed={
                        draft.customer?.kind === 'EXISTING' &&
                        draft.customer.userId === option.value
                    }
                    onClick={() => void select(String(option.value))}
                >
                    {option.label}
                </Button>
            ))}
            {email && (
                <div className="space-y-2">
                    <p>{t('admin-billing.agreements.customer.willBeCreated')}</p>
                    <form.Field name="name">
                        {(field) => (
                            <>
                                <Label htmlFor="agreement-customer-name">
                                    {t('admin-billing.agreements.customer.name')}
                                </Label>
                                <Input
                                    id="agreement-customer-name"
                                    value={field.state.value}
                                    maxLength={100}
                                    onChange={(event) => {
                                        field.handleChange(event.target.value);
                                        onDirty();
                                    }}
                                />
                            </>
                        )}
                    </form.Field>
                    <form.Field name="customerAsked">
                        {(field) => (
                            <Label>
                                <input
                                    type="checkbox"
                                    checked={field.state.value}
                                    onChange={(event) => {
                                        field.handleChange(event.target.checked);
                                        onDirty();
                                    }}
                                />
                                {t('admin-billing.agreements.customer.customerAsked')}
                            </Label>
                        )}
                    </form.Field>
                </div>
            )}
            {eligibility && (
                <section aria-label={t('admin-billing.agreements.wizard.eligibility')}>
                    {!eligibility.claimed && (
                        <p>{t('admin-billing.agreements.customer.notActivated')}</p>
                    )}
                    <AgreementBlockingList
                        rows={[
                            ...eligibility.warnings.map((warning) => warning.row),
                            ...eligibility.blocking
                        ]}
                        userId={
                            draft.customer?.kind === 'EXISTING' ? draft.customer.userId : undefined
                        }
                    />
                    {eligibility.currentAgreement && (
                        <Link
                            to={ADMIN_ROUTES.agreements.detail}
                            params={{ agreementId: eligibility.currentAgreement.agreementId }}
                        >
                            {t('admin-billing.agreements.wizard.currentAgreement', {
                                id: eligibility.currentAgreement.agreementId
                            })}{' '}
                            ·{' '}
                            {t(
                                `admin-billing.agreements.status.${eligibility.currentAgreement.status}`
                            )}
                        </Link>
                    )}
                </section>
            )}
            <form.Field name="tradeName">
                {(field) => (
                    <>
                        <Label htmlFor="agreement-trade-name">
                            {t('admin-billing.agreements.list.columns.tradeName')}
                        </Label>
                        <Input
                            id="agreement-trade-name"
                            required
                            maxLength={120}
                            value={field.state.value}
                            onChange={(event) => {
                                field.handleChange(event.target.value);
                                onChange({ tradeName: event.target.value });
                            }}
                        />
                    </>
                )}
            </form.Field>
            <form.Field name="internalNotes">
                {(field) => (
                    <>
                        <Label htmlFor="agreement-notes">
                            {t('admin-billing.agreements.detail.notes')}
                        </Label>
                        <Textarea
                            id="agreement-notes"
                            maxLength={2000}
                            value={field.state.value}
                            onChange={(event) => {
                                field.handleChange(event.target.value);
                                onChange({ internalNotes: event.target.value });
                            }}
                        />
                    </>
                )}
            </form.Field>
            <form.Subscribe selector={(state) => state.values}>
                {(value) => (
                    <Button
                        type="submit"
                        disabled={
                            busy ||
                            Boolean(error) ||
                            !AgreementCustomerSchema.safeParse(
                                email
                                    ? {
                                          kind: 'NEW',
                                          email,
                                          name: value.name,
                                          customerAsked: value.customerAsked
                                      }
                                    : draft.customer
                            ).success ||
                            !AgreementCreateRequestSchema.shape.tradeName.safeParse(value.tradeName)
                                .success ||
                            value.internalNotes.length > 2000
                        }
                    >
                        {t('admin-billing.agreements.wizard.next')}
                    </Button>
                )}
            </form.Subscribe>
        </form>
    );
}
