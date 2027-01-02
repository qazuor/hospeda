import { useId, useRef, useState } from 'react';
import { Dialog } from '@/components/shared/ui/Dialog.client';
import {
    type AgreementContinuation,
    agreementsApi
} from '@/lib/api/endpoints-protected-agreements';
import type { ApiError } from '@/lib/api/types';
import type { AgreedPlanEntry } from '@/lib/billing/agreed-plan-view';
import { agreementOfferGoneKey, agreementResponseErrorKey } from '@/lib/billing/agreement-refusal';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { formatPrice } from '@/lib/format-utils';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { Button } from '../ui';
import styles from './AgreedPlanCard.module.css';
import { AgreementAuthorizeForm } from './AgreementAuthorizeForm.client';
import { AgreementManualPayment } from './AgreementManualPayment';
import { AgreementTerms } from './AgreementTerms';

/** Owner-only choices for one offered version; interest and adjustment never unlock service. */
export function AgreementResponsePanel({
    entry,
    locale,
    accountEmail,
    onContinued,
    onOfferGone
}: {
    readonly entry: AgreedPlanEntry;
    readonly locale: SupportedLocale;
    readonly accountEmail: string;
    /** Takes over from the page reload once the offer was left, as on a publish surface. */
    readonly onContinued?: () => void;
    /** Takes over when the server says the offer is over, with the key that explains it. */
    readonly onOfferGone?: (input: { readonly messageKey: string }) => void;
}) {
    const t = createT(locale);
    const messageId = useId();
    const [dialog, setDialog] = useState<'accept' | 'adjust' | 'continue' | null>(null);
    const [busy, setBusy] = useState(false);
    const working = useRef(false);
    const [authorizing, setAuthorizing] = useState(false);
    const [message, setMessage] = useState('');
    const [sent, setSent] = useState(entry.adjustmentRequests.length > 0);
    const [interested, setInterested] = useState(entry.interestRecorded);
    const [closing, setClosing] = useState(entry.responseState === 'CLOSING');
    const [finished, setFinished] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState<AgreementContinuation | null>(null);
    const ids = useRef<Partial<Record<'adjust' | 'interest' | 'continue', string>>>({});
    const request = (action: 'adjust' | 'interest' | 'continue') => {
        const requestId = ids.current[action] ?? crypto.randomUUID();
        ids.current[action] = requestId;
        return { agreementId: entry.agreementId, versionId: entry.version.versionId, requestId };
    };
    const waiting = entry.responseState === 'WAITING_FOR_TITLES' && !entry.installmentLapsed;
    const manual = entry.version.paymentMethod === 'MANUAL';
    const acceptBlocked = !manual && entry.authorize?.allowed !== true;
    function showError(failure: ApiError) {
        const goneKey = agreementOfferGoneKey(failure);
        if (goneKey && onOfferGone) {
            onOfferGone({ messageKey: goneKey });
            return;
        }
        setError(agreementResponseErrorKey(failure));
        if (failure.reason === 'AGREEMENT_RESPONSE_CLOSING') {
            setClosing(true);
            setDialog(null);
        }
    }
    async function run(operation: () => Promise<void>) {
        if (working.current) return;
        working.current = true;
        setBusy(true);
        setError(null);
        try {
            await operation();
        } catch {
            setError('billing.agreements.response.error');
        } finally {
            working.current = false;
            setBusy(false);
        }
    }
    async function openContinuation() {
        setDialog('continue');
        setPreview(null);
        await run(async () => {
            const result = await agreementsApi.continuationPreview({
                agreementId: entry.agreementId,
                versionId: entry.version.versionId
            });
            if (!result.ok) {
                showError(result.error);
                return;
            }
            if (result.data.versionId !== entry.version.versionId) {
                const messageKey = 'billing.agreements.errors.AGREEMENT_VERSION_NOT_OFFERED';
                if (onOfferGone) onOfferGone({ messageKey });
                else setError(messageKey);
                return;
            }
            setPreview(result.data);
        });
    }
    const close = () => {
        if (!working.current && !authorizing) {
            setDialog(null);
            setError(null);
        }
    };
    if (closing) return <p role="status">{t('billing.agreements.response.closing')}</p>;
    if (finished) return <p role="status">{t('billing.agreements.response.continued')}</p>;
    if (
        entry.status !== 'OFFERED' ||
        !entry.canRespond ||
        (!manual && entry.responseState === 'EXPIRED')
    )
        return null;
    return (
        <div className={styles.blocks}>
            <h3>{t('billing.agreements.response.title')}</h3>
            <p>{t('billing.agreements.response.body')}</p>
            {entry.payer?.rejectionCause && !waiting && (
                <p role="alert">{t('billing.checkout.signup.rejection.providerRejected')}</p>
            )}
            {sent && <p role="status">{t('billing.agreements.response.sent')}</p>}
            {interested && <p role="status">{t('billing.agreements.response.interestSent')}</p>}
            {error && !dialog && <p role="alert">{t(error)}</p>}
            <div className={styles.actions}>
                <Button
                    disabled={busy || (waiting ? interested : acceptBlocked)}
                    onClick={() => {
                        if (!waiting) {
                            setError(null);
                            setDialog('accept');
                            return;
                        }
                        void run(async () => {
                            const result = await agreementsApi.interest(request('interest'));
                            if (!result.ok) {
                                showError(result.error);
                                return;
                            }
                            setInterested(true);
                        });
                    }}
                >
                    {t(
                        waiting
                            ? 'billing.agreements.response.interest'
                            : 'billing.agreements.response.accept'
                    )}
                </Button>
                <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                        setError(null);
                        setDialog('adjust');
                    }}
                >
                    {t('billing.agreements.response.adjust')}
                </Button>
                <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void openContinuation()}
                >
                    {t('billing.agreements.response.continue')}
                </Button>
            </div>
            <Dialog
                isOpen={dialog !== null}
                onClose={close}
                closeOnEscape={!busy && !authorizing}
                closeOnOverlayClick={!busy && !authorizing}
                ariaLabel={t(
                    dialog === 'adjust'
                        ? 'billing.agreements.response.adjust'
                        : dialog === 'continue'
                          ? 'billing.agreements.response.continue'
                          : 'billing.agreements.response.accept'
                )}
            >
                <div
                    className={styles.blocks}
                    aria-busy={busy}
                >
                    {dialog === 'accept' &&
                        (manual ? (
                            entry.openInstallment && !entry.installmentLapsed ? (
                                <AgreementManualPayment
                                    installment={entry.openInstallment}
                                    howToPay={entry.howToPay}
                                    locale={locale}
                                    suspended={false}
                                />
                            ) : (
                                <p>
                                    <a href={`/${locale}/contacto/`}>
                                        {t('billing.agreements.response.contact')}
                                    </a>
                                </p>
                            )
                        ) : (
                            <AgreementAuthorizeForm
                                entry={entry}
                                locale={locale}
                                accountEmail={accountEmail}
                                onInFlightChange={setAuthorizing}
                            />
                        ))}
                    {dialog === 'adjust' && (
                        <form
                            className={styles.form}
                            onSubmit={(event) => {
                                event.preventDefault();
                                if (!message.trim() || message.trim().length > 2000) return;
                                void run(async () => {
                                    const result = await agreementsApi.adjustment({
                                        ...request('adjust'),
                                        message: message.trim()
                                    });
                                    if (!result.ok) {
                                        showError(result.error);
                                        return;
                                    }
                                    setSent(true);
                                    setMessage('');
                                    delete ids.current.adjust;
                                    setDialog(null);
                                });
                            }}
                        >
                            <label htmlFor={messageId}>
                                {t('billing.agreements.response.message')}
                            </label>
                            <textarea
                                id={messageId}
                                value={message}
                                maxLength={2000}
                                required
                                disabled={busy}
                                onChange={(event) => {
                                    setMessage(event.target.value);
                                    delete ids.current.adjust;
                                }}
                            />
                            <Button
                                type="submit"
                                disabled={busy || !message.trim()}
                            >
                                {t('billing.agreements.response.send')}
                            </Button>
                        </form>
                    )}
                    {dialog === 'continue' && (
                        <>
                            {busy && !preview && (
                                <p role="status">{t('billing.agreements.link.loading')}</p>
                            )}
                            {preview && (
                                <>
                                    <p>{t('billing.agreements.response.forgone')}</p>
                                    <AgreementTerms
                                        lines={preview.itemsForgone.lines}
                                        items={preview.itemsForgone.items}
                                        locale={locale}
                                    />
                                    <ul>
                                        {preview.billingConsequences.map((consequence) => (
                                            <li key={consequence}>
                                                {t(
                                                    `billing.agreements.response.consequences.${consequence}`
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                    {preview.comparison && (
                                        <p>
                                            {t(
                                                'billing.agreements.response.higherPrice',
                                                undefined,
                                                {
                                                    amount: formatPrice({
                                                        amount:
                                                            preview.comparison.differenceMinor /
                                                            100,
                                                        currency: preview.comparison.currency,
                                                        locale,
                                                        showDecimals: true
                                                    }),
                                                    cycle: t(
                                                        `billing.agreements.response.perCycle.${preview.comparison.cycle}`
                                                    )
                                                }
                                            )}
                                        </p>
                                    )}
                                    <Button
                                        disabled={busy}
                                        onClick={() =>
                                            void run(async () => {
                                                const result = await agreementsApi.continueWithout({
                                                    ...request('continue'),
                                                    confirmed: true
                                                });
                                                if (!result.ok) {
                                                    showError(result.error);
                                                    return;
                                                }
                                                setDialog(null);
                                                if (result.data.status === 'CLOSING')
                                                    setClosing(true);
                                                else if (onContinued) onContinued();
                                                else {
                                                    setFinished(true);
                                                    scheduleSubscriptionRefresh({ delayMs: 0 });
                                                }
                                            })
                                        }
                                    >
                                        {t('billing.agreements.response.confirm')}
                                    </Button>
                                </>
                            )}
                        </>
                    )}
                    {error && <p role="alert">{t(error)}</p>}
                    <Button
                        variant="ghost"
                        disabled={busy || authorizing}
                        onClick={close}
                    >
                        {t('billing.agreements.response.back')}
                    </Button>
                </div>
            </Dialog>
        </div>
    );
}
