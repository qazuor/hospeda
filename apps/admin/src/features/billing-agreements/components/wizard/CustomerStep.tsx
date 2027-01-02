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
import {
    type AgreementWizardDraft,
    currentAgreementEffect
} from '../../lib/agreement-wizard-draft';
import { AgreementBlockingList } from '../AgreementBlockingList';
import { AgreementOfferWarnings } from '../AgreementOfferWarnings';

/** A search result with the account's own handle, which tells two people of one name apart. */
const optionText = ({ label, description }: SelectOption) =>
    description ? `${label} · ${description}` : label;

/** Customer selection uses read-only ports supplied by the wizard container. */
export function CustomerStep({
    draft,
    actorId,
    searchUsers,
    lookup,
    readEligibility,
    onChange,
    onNext,
    onDirty,
    initialEligibility,
    initialName = ''
}: {
    readonly draft: AgreementWizardDraft;
    readonly actorId: string;
    readonly searchUsers: (query: string) => Promise<SelectOption[]>;
    readonly lookup: (input: { email: string }) => Promise<AgreementCustomerLookupResponse>;
    readonly readEligibility: (userId: string) => Promise<AdminAgreementEligibilityResponse>;
    readonly onChange: (
        patch: Partial<AgreementWizardDraft>,
        eligibility?: AdminAgreementEligibilityResponse | null,
        name?: string
    ) => void;
    readonly onNext: () => void;
    readonly onDirty: () => void;
    readonly initialEligibility?: AdminAgreementEligibilityResponse;
    readonly initialName?: string;
}) {
    const { t } = useTranslations();
    const [query, setQuery] = useState(draft.customer?.kind === 'NEW' ? draft.customer.email : '');
    const [options, setOptions] = useState<SelectOption[]>([]);
    const [nobody, setNobody] = useState(false);
    const [chosen, setChosen] = useState(initialName);
    const [match, setMatch] = useState<AgreementCustomerLookupResponse>();
    const [email, setEmail] = useState(draft.customer?.kind === 'NEW' ? draft.customer.email : '');
    const [eligibility, setEligibility] = useState<AdminAgreementEligibilityResponse | undefined>(
        initialEligibility
    );
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const generation = useRef(0);
    const form = useForm({
        defaultValues: {
            name: draft.customer?.kind === 'NEW' ? draft.customer.name : '',
            customerAsked: draft.customer?.kind === 'NEW' && draft.customer.customerAsked,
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
            if (
                !customer.success ||
                !tradeName.success ||
                !notes.success ||
                busy ||
                error ||
                refused
            )
                return;
            onChange({
                customer: customer.data,
                tradeName: tradeName.data,
                internalNotes: notes.data
            });
            onNext();
        }
    });
    const refusal = currentAgreementEffect({ eligibility });
    const refused =
        (refusal !== null && refusal !== 'ENDING') ||
        Boolean(eligibility?.blocking.length) ||
        (draft.customer?.kind === 'EXISTING' && draft.customer.userId === actorId);
    /** Nothing said about one customer, the declaration least of all, passes to the next one. */
    const dropCustomer = () => {
        // A prefilled new customer with no usable email is not a customer yet.
        const had = Boolean(email || draft.customer?.kind === 'EXISTING' || draft.customer?.email);
        if (had) form.reset({ name: '', customerAsked: false, tradeName: '', internalNotes: '' });
        setEligibility(undefined);
        setEmail('');
        setChosen('');
        setError('');
        onChange(
            { customer: null, ...(had ? { tradeName: '', internalNotes: '' } : {}) },
            null,
            ''
        );
    };
    const select = async ({ userId, name }: { userId: string; name: string }) => {
        if (userId === actorId) {
            dropCustomer();
            setError(t('admin-billing.agreements.reasons.ADMINISTRATIVE_ACTION_FORBIDDEN'));
            return;
        }
        const request = ++generation.current;
        dropCustomer();
        setBusy(true);
        try {
            const result = await readEligibility(userId);
            if (request !== generation.current) return;
            setEligibility(result);
            setChosen(name);
            onChange({ customer: { kind: 'EXISTING', userId } }, result, name);
        } catch (cause) {
            if (request === generation.current)
                setError(agreementErrorMessage({ error: cause, t }));
        } finally {
            if (request === generation.current) setBusy(false);
        }
    };
    const search = async () => {
        const request = ++generation.current;
        dropCustomer();
        setBusy(true);
        setMatch(undefined);
        setOptions([]);
        setNobody(false);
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
                if (request !== generation.current) return;
                setOptions(result);
                setNobody(result.length === 0);
            }
        } catch (cause) {
            if (request === generation.current)
                setError(agreementErrorMessage({ error: cause, t }));
        } finally {
            if (request === generation.current) setBusy(false);
        }
    };
    const chosenId = draft.customer?.kind === 'EXISTING' ? draft.customer.userId : undefined;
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
                    setNobody(false);
                    dropCustomer();
                    onDirty();
                }}
                onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    if (!busy && query.trim()) void search();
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
            {chosenId === actorId && (
                <p role="alert">
                    {t('admin-billing.agreements.reasons.ADMINISTRATIVE_ACTION_FORBIDDEN')}
                </p>
            )}
            {nobody && <p role="status">{t('admin-billing.agreements.wizard.nobodyFound')}</p>}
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
                        onClick={() =>
                            void select({
                                userId: match.userId,
                                name: [match.displayName, query.trim()].filter(Boolean).join(' · ')
                            })
                        }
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
                    onClick={() =>
                        void select({ userId: String(option.value), name: optionText(option) })
                    }
                >
                    {optionText(option)}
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
                    <p role="status">
                        {t('admin-billing.agreements.wizard.chosen', { name: chosen })}
                    </p>
                    {!eligibility.claimed && (
                        <p>{t('admin-billing.agreements.customer.notActivated')}</p>
                    )}
                    {refusal && refusal !== 'ENDING' && (
                        <p role="alert">{t(`admin-billing.agreements.reasons.${refusal}`)}</p>
                    )}
                    {eligibility.blocking.length > 0 && (
                        <>
                            <p>{t('admin-billing.agreements.blocking.title')}</p>
                            <AgreementBlockingList
                                rows={eligibility.blocking}
                                userId={chosenId}
                            />
                        </>
                    )}
                    <AgreementOfferWarnings
                        warnings={eligibility.warnings}
                        userId={chosenId}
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
                {(value) => {
                    const incomplete =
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
                        value.internalNotes.length > 2000;
                    return (
                        <>
                            {incomplete && (
                                <p id="agreement-customer-missing">
                                    {t('admin-billing.agreements.wizard.customerMissing')}
                                </p>
                            )}
                            <Button
                                type="submit"
                                aria-describedby={
                                    incomplete ? 'agreement-customer-missing' : undefined
                                }
                                disabled={busy || Boolean(error) || refused || incomplete}
                            >
                                {t('admin-billing.agreements.wizard.next')}
                            </Button>
                        </>
                    );
                }}
            </form.Subscribe>
        </form>
    );
}
