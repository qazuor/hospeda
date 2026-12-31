/**
 * @file AccountClaim.client.tsx
 * @description The one screen of a customer whose account was prepared by Hospeda
 * (HOS-354 §6.7): see the listings, choose a password, accept, and they are live.
 *
 * Hydration: `client:load`, it is the whole page.
 */

import {
    type AccountClaimResult,
    type AccountClaimView,
    StrongPasswordSchema
} from '@repo/schemas';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { GradientButton } from '@/components/ui/GradientButtonReact';
import { PasswordField, type PasswordFieldI18n } from '@/components/ui/PasswordField.client';
import { accountClaimApi } from '@/lib/api/endpoints-account-claim';
import { translateApiError } from '@/lib/api-errors';
import { refreshBetterAuthSession } from '@/lib/auth-client';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    buildListingPath,
    buildListingPreviewUrl
} from '@/lib/listing-preview/listing-preview-url';
import { resolvePublishEditorPath } from '@/lib/publish/publish-listing';
import { publishRefusalText } from '@/lib/publish/publish-refusal-text';
import { applySessionPreferences } from '@/lib/sign-in-preferences';
import { buildUrl } from '@/lib/urls';
import styles from './AccountClaim.module.css';
import { ClaimMessage } from './ClaimMessage';
import { useClaimToken } from './use-claim-token';

/** Props of {@link AccountClaim}. */
export interface AccountClaimProps {
    readonly locale: SupportedLocale;
}

type State =
    | { readonly kind: 'loading' | 'invalid' | 'failed' }
    | { readonly kind: 'form'; readonly view: AccountClaimView }
    | {
          readonly kind: 'done';
          readonly result: AccountClaimResult;
          /** What the preview announced. */
          readonly view: AccountClaimView;
      };

/** The link is worth nothing, or the account could not be read. */
function ClaimProblem({
    locale,
    problem
}: AccountClaimProps & { readonly problem: 'invalid' | 'failed' }) {
    const { t } = createTranslations(locale);
    return (
        <ClaimMessage
            tone="warning"
            title={t(`account.claim.${problem}.title`)}
            text={t(`account.claim.${problem}.text`)}
        >
            <div className={styles.actions}>
                <GradientButton
                    as="a"
                    href={buildUrl({ locale, path: 'contacto' })}
                    label={t('account.claim.contact')}
                    variant="primary"
                    shape="rounded"
                />
            </div>
        </ClaimMessage>
    );
}

/** Identifies one draft in both the preview and the result of a claim. */
const listingKey = ({ vertical, slug }: { readonly vertical: string; readonly slug: string }) =>
    `${vertical}:${slug}`;

/** What the proposal holds back, as the server announced it: nothing, some drafts or all. */
function proposalTextKey(input: { readonly waiting: number; readonly total: number }) {
    if (input.waiting === 0) return 'account.claim.pendingProposal';
    return input.waiting === input.total
        ? 'account.claim.pendingProposalWaiting'
        : 'account.claim.pendingProposalSome';
}

/** The account is claimed: what was published and what still needs something. */
function ClaimDone({
    locale,
    result,
    view
}: AccountClaimProps & {
    readonly result: AccountClaimResult;
    readonly view: AccountClaimView;
}) {
    const { t, tPlural } = createTranslations(locale);
    const { listings, signedIn } = result;
    const pending = listings.some((listing) => listing.state !== 'PUBLISHED');
    const outcome = listings.length === 0 ? 'account' : pending ? 'someMissing' : 'published';
    const pendingProposal = view.pendingAgreementResponse;
    const held = new Set(view.listings.filter((item) => item.waitsForProposal).map(listingKey));
    const manual = new Set(view.listings.filter((item) => item.needsPublishPress).map(listingKey));
    // Only what was announced to wait and did not get published.
    const waiting = new Set(
        listings
            .filter((item) => item.state === 'PENDING' && held.has(listingKey(item)))
            .map(listingKey)
    );
    const outcomeText =
        outcome === 'published'
            ? tPlural('account.claim.done.published', listings.length)
            : t(`account.claim.done.${outcome}`);
    return (
        <ClaimMessage
            tone="success"
            title={t('account.claim.done.title')}
            text={
                waiting.size > 0
                    ? t(proposalTextKey({ waiting: waiting.size, total: listings.length }))
                    : outcomeText
            }
        >
            {pendingProposal && waiting.size === 0 && (
                <p className={styles.text}>{t('account.claim.pendingProposal')}</p>
            )}
            {listings.some((item) => item.state === 'PENDING' && manual.has(listingKey(item))) && (
                <p className={styles.text}>{t('account.claim.needsPublishPress')}</p>
            )}
            {listings.length > 0 && (
                <ul className={styles.list}>
                    {listings.map(({ vertical, id, slug, name, state: listingState, reason }) => (
                        <li
                            key={id}
                            className={styles.item}
                        >
                            <span className={styles.itemName}>
                                {name}
                                {waiting.has(listingKey({ vertical, slug })) && (
                                    <span className={styles.itemReason}>
                                        {t('account.claim.waitsForProposal')}
                                    </span>
                                )}
                                {listingState === 'PENDING' &&
                                    manual.has(listingKey({ vertical, slug })) && (
                                        <span className={styles.itemReason}>
                                            {t('account.claim.publishYourself')}
                                        </span>
                                    )}
                                {reason && (
                                    <span className={styles.itemReason}>
                                        {publishRefusalText({
                                            vertical,
                                            reason,
                                            t,
                                            fallback: t('account.claim.done.refused')
                                        })}
                                    </span>
                                )}
                            </span>
                            <a
                                className={styles.link}
                                href={
                                    listingState === 'PUBLISHED'
                                        ? buildListingPath({ vertical, locale, slug })
                                        : buildUrl({
                                              locale,
                                              path: resolvePublishEditorPath({ vertical, id })
                                          })
                                }
                            >
                                {t(
                                    listingState === 'PUBLISHED'
                                        ? 'account.claim.done.see'
                                        : 'account.claim.done.fix'
                                )}
                            </a>
                        </li>
                    ))}
                </ul>
            )}
            <div className={styles.actions}>
                <GradientButton
                    as="a"
                    // A pending proposal is answered in My account, which asks for the session.
                    href={buildUrl({
                        locale,
                        path: signedIn || pendingProposal ? 'mi-cuenta' : 'auth/signin'
                    })}
                    label={t(
                        signedIn || pendingProposal
                            ? 'account.claim.done.toAccount'
                            : 'account.claim.done.signIn'
                    )}
                    variant="primary"
                    shape="rounded"
                />
            </div>
        </ClaimMessage>
    );
}

/** Reads the link and lets its owner claim the account. */
export function AccountClaim({ locale }: AccountClaimProps) {
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    const token = useClaimToken();
    const [state, setState] = useState<State>({ kind: 'loading' });
    const [password, setPassword] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [accepted, setAccepted] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (token === undefined) return;
        if (token === null) {
            setState({ kind: 'invalid' });
            return;
        }
        let active = true;
        void accountClaimApi.view({ token }).then((result) => {
            if (!active) return;
            if (result.ok) setState({ kind: 'form', view: result.data });
            else setState({ kind: result.error.status === 404 ? 'invalid' : 'failed' });
        });
        return () => {
            active = false;
        };
    }, [token]);

    if (state.kind !== 'form' && state.kind !== 'done') {
        if (state.kind !== 'loading')
            return (
                <ClaimProblem
                    locale={locale}
                    problem={state.kind}
                />
            );
        return (
            <section
                className={styles.card}
                aria-busy="true"
            >
                <p className={styles.text}>{t('account.claim.loading')}</p>
            </section>
        );
    }
    if (state.kind === 'done') {
        return (
            <ClaimDone
                locale={locale}
                result={state.result}
                view={state.view}
            />
        );
    }

    const { view } = state;
    const publishes = view.listings.length > 0;
    // The server says which drafts a pending proposal holds; promise only a whole publication.
    const waiting = view.listings.filter((item) => item.waitsForProposal).length;
    const manual = view.listings.filter((item) => item.needsPublishPress).length;
    const publishesNow = publishes && waiting === 0 && manual === 0;
    const passwordI18n: PasswordFieldI18n = {
        showPassword: t('auth.signUp.showPassword'),
        hidePassword: t('auth.signUp.hidePassword'),
        strength: {
            weak: t('auth.signUp.strength.weak'),
            medium: t('auth.signUp.strength.medium'),
            strong: t('auth.signUp.strength.strong')
        },
        rules: {
            length: t('auth.signUp.rules.length'),
            upper: t('auth.signUp.rules.upper'),
            lower: t('auth.signUp.rules.lower'),
            digit: t('auth.signUp.rules.digit'),
            special: t('auth.signUp.rules.special')
        }
    };

    const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
        event.preventDefault();
        if (busy || !token) return;
        if (!StrongPasswordSchema.safeParse(password).success) {
            setError(t('auth.signUp.errors.passwordWeak'));
            return;
        }
        if (password !== confirmation) {
            setError(t('auth.resetPassword.passwordMismatch'));
            return;
        }
        if (!accepted) {
            setError(t('account.claim.termsMissing'));
            return;
        }
        setBusy(true);
        setError(null);
        const result = await accountClaimApi.claim({ token, password, acceptTerms: true });
        if (result.ok) {
            if (result.data.signedIn) {
                await refreshBetterAuthSession();
                // This sign-in never leaves the page: same resolution, in place (HOS-3226).
                await applySessionPreferences({ pageLocale: locale });
            }
            setState({ kind: 'done', result: result.data, view });
            return;
        }
        setBusy(false);
        if (result.error.status === 404) setState({ kind: 'invalid' });
        else setError(translateApiError({ error: result.error, t }));
    };

    return (
        <section
            className={styles.card}
            aria-labelledby="account-claim-heading"
        >
            <h1
                id="account-claim-heading"
                className={styles.heading}
            >
                {view.name
                    ? t('account.claim.titleNamed', undefined, { name: view.name })
                    : t('account.claim.title')}
            </h1>
            <p className={styles.text}>
                {publishesNow
                    ? tPlural('account.claim.introListings', view.listings.length)
                    : t('account.claim.intro')}
            </p>
            {view.pendingAgreementResponse && (
                <p className={styles.text}>
                    {t(proposalTextKey({ waiting, total: view.listings.length }))}
                </p>
            )}
            {waiting > 0 && manual === 0 && waiting < view.listings.length && (
                <p className={styles.text}>{t('account.claim.pendingProposalOthers')}</p>
            )}
            {manual > 0 && <p className={styles.text}>{t('account.claim.needsPublishPress')}</p>}
            {publishes && (
                <ul className={styles.list}>
                    {view.listings.map((item) => {
                        const { vertical, slug, name, previewToken } = item;
                        const { waitsForProposal, needsPublishPress } = item;
                        return (
                            <li
                                key={previewToken}
                                className={styles.item}
                            >
                                <span className={styles.itemName}>
                                    {name}
                                    {waitsForProposal && waiting < view.listings.length && (
                                        <span className={styles.itemReason}>
                                            {t('account.claim.waitsForProposal')}
                                        </span>
                                    )}
                                    {needsPublishPress && (
                                        <span className={styles.itemReason}>
                                            {t('account.claim.publishYourself')}
                                        </span>
                                    )}
                                </span>
                                <a
                                    className={styles.link}
                                    href={buildListingPreviewUrl({
                                        origin: '',
                                        vertical,
                                        locale,
                                        slug,
                                        token: previewToken
                                    })}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={t('account.claim.previewOf', undefined, { name })}
                                >
                                    {t('account.claim.preview')}
                                </a>
                            </li>
                        );
                    })}
                </ul>
            )}
            {view.trials.map(({ vertical, days }) => (
                <p
                    key={vertical}
                    className={styles.text}
                >
                    {tPlural(`account.claim.trial.${vertical}`, days)}
                </p>
            ))}
            <form
                className={styles.form}
                onSubmit={(event) => void submit(event)}
                noValidate
            >
                <p className={styles.text}>
                    {t('account.claim.email', undefined, { email: view.email })}
                </p>
                {/* Lets a password manager store the pair. */}
                <input
                    type="email"
                    name="username"
                    autoComplete="username"
                    value={view.email}
                    readOnly
                    hidden
                />
                <PasswordField
                    id="account-claim-password"
                    name="password"
                    label={t('account.claim.password')}
                    value={password}
                    onChange={setPassword}
                    autoComplete="new-password"
                    required
                    showStrength
                    showRuleChecklist
                    i18n={passwordI18n}
                />
                <PasswordField
                    id="account-claim-password-confirmation"
                    name="passwordConfirmation"
                    label={t('auth.signUp.confirmPassword')}
                    value={confirmation}
                    onChange={setConfirmation}
                    placeholder={t('auth.signUp.confirmPasswordPlaceholder')}
                    autoComplete="new-password"
                    required
                    i18n={passwordI18n}
                />
                <label className={styles.terms}>
                    <input
                        type="checkbox"
                        name="acceptTerms"
                        checked={accepted}
                        onChange={(event) => setAccepted(event.target.checked)}
                        required
                    />
                    <span className={styles.text}>
                        {t('account.claim.accept')}{' '}
                        <a
                            href={buildUrl({ locale, path: 'legal/terminos' })}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {t('auth.signUp.legalTerms')}
                        </a>{' '}
                        {t('auth.signUp.legalAnd')}{' '}
                        <a
                            href={buildUrl({ locale, path: 'legal/privacidad' })}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {t('auth.signUp.legalPrivacy')}
                        </a>
                        .
                    </span>
                </label>
                <p className={styles.text}>{t('account.claim.access')}</p>
                {error && (
                    <p
                        className={styles.error}
                        role="alert"
                    >
                        {error}
                    </p>
                )}
                <GradientButton
                    as="button"
                    type="submit"
                    variant="accent"
                    shape="rounded"
                    disabled={busy}
                    label={
                        busy
                            ? t('account.claim.submitting')
                            : publishesNow
                              ? tPlural('account.claim.submitListings', view.listings.length)
                              : t('account.claim.submit')
                    }
                />
                <p className={styles.text}>
                    {t('account.claim.expires', undefined, {
                        date: formatDate({ date: view.expiresAt, locale })
                    })}
                </p>
            </form>
        </section>
    );
}
