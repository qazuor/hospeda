import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type PublishVerticalSlug, promoCodeApi } from '@/lib/api/endpoints-protected';
import {
    parseRedeemResult,
    readRedeemRejection,
    redeemRejectionKey,
    resolveRedeemNotice
} from '@/lib/billing/promo-redeem';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PromoCodeRedeem.module.css';
import { Button, Disclosure, Field, TextInput } from './ui';

export interface PromoCodeRedeemProps {
    readonly vertical: PublishVerticalSlug;
    readonly locale: SupportedLocale;
    readonly offer: 'SUBSCRIPTION' | 'TRIAL';
    readonly subscriptionId?: string;
}
type State = 'idle' | 'pending' | 'done' | 'rejected' | 'error' | 'empty' | 'invalid';

/** Inline promo redemption for subscriptions and active trials. */
export function PromoCodeRedeem({ vertical, locale, offer, subscriptionId }: PromoCodeRedeemProps) {
    const { t, tPlural } = createTranslations(locale);
    // Announces hydration with `data-hydrated` (same ref-based pattern as
    // SignupCheckout, HOS-1890): the input is server-rendered, so a code typed
    // before React attaches stays in the DOM while `code` state is still '' and
    // the submit sends an empty code (HOS-2401).
    const rootRef = useRef<HTMLElement>(null);
    useEffect(() => {
        rootRef.current?.setAttribute('data-hydrated', 'true');
    }, []);
    const [state, setState] = useState<State>('idle');
    const [lines, setLines] = useState<
        readonly {
            readonly key: string;
            readonly params?: Readonly<Record<string, string | number>>;
        }[]
    >([]);
    const [reason, setReason] = useState<ReturnType<typeof readRedeemRejection>>(null);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const code = String(new FormData(event.currentTarget).get('code') ?? '')
            .toUpperCase()
            .replace(/\s+/g, '');
        if (!code) {
            setState('empty');
            return;
        }
        setState('pending');
        setReason(null);
        try {
            const result = await promoCodeApi.redeem({
                code,
                vertical
            });
            if (!result.ok) {
                const rejected = readRedeemRejection({ result });
                setReason(rejected);
                setState(rejected ? 'rejected' : result.error.status === 400 ? 'invalid' : 'error');
                return;
            }
            const parsed = parseRedeemResult({ result });
            if (!parsed) {
                setState('error');
                return;
            }
            setLines(resolveRedeemNotice({ result: parsed, locale }));
            setState('done');
            if (parsed.kind === 'DISCOUNT' && subscriptionId) {
                window.dispatchEvent(new Event(`subscription-promo-redeemed:${subscriptionId}`));
            }
        } catch {
            setState('error');
        }
    }

    const titleKey =
        offer === 'TRIAL'
            ? 'account.subscription.promoRedeem.trialTitle'
            : 'account.subscription.promoRedeem.subscriptionTitle';
    return (
        <section
            ref={rootRef}
            className={styles.root}
            data-testid="promo-redeem"
            data-vertical={vertical}
        >
            {/* Closed by default (HOS-2694): the summary is visible, so the island hydrates
                (`client:visible`) as soon as it scrolls into view, before anyone opens it. */}
            <Disclosure summary={t(titleKey)}>
                <form
                    className={styles.form}
                    noValidate
                    onSubmit={(event) => void submit(event)}
                >
                    <Field
                        label={t('account.subscription.promoRedeem.label')}
                        locale={locale}
                        id={`promo-code-${vertical}-${offer}`}
                        className={styles.field}
                        required
                        error={
                            state === 'empty' || state === 'invalid' ? (
                                <span role="alert">
                                    {t(`account.subscription.promoRedeem.${state}`)}
                                </span>
                            ) : undefined
                        }
                    >
                        <TextInput
                            name="code"
                            autoComplete="off"
                            onChange={() => {
                                if (state === 'empty' || state === 'invalid') setState('idle');
                            }}
                            maxLength={64}
                        />
                    </Field>
                    <Button
                        type="submit"
                        disabled={state === 'pending'}
                    >
                        {t(
                            state === 'pending'
                                ? 'account.subscription.promoRedeem.pending'
                                : 'account.subscription.promoRedeem.submit'
                        )}
                    </Button>
                </form>
                <div
                    className={styles.result}
                    aria-live="polite"
                >
                    {state === 'done' && (
                        <div data-testid="promo-redeem-notice">
                            {lines.map((line) => (
                                <p key={line.key}>
                                    {line.params?.count === undefined
                                        ? t(line.key, undefined, line.params)
                                        : tPlural(
                                              line.key,
                                              line.params.count as number,
                                              line.params
                                          )}
                                </p>
                            ))}
                        </div>
                    )}
                    {state === 'rejected' && reason && (
                        <p data-testid="promo-redeem-error">{t(redeemRejectionKey({ reason }))}</p>
                    )}
                    {state === 'error' && (
                        <p data-testid="promo-redeem-error">
                            {t('account.subscription.promoRedeem.error')}
                        </p>
                    )}
                </div>
            </Disclosure>
        </section>
    );
}
