/**
 * @file WhatsAppAssistantSection.client.tsx
 * @description React island that links and unlinks the owner's WhatsApp number
 * to the Hospeda assistant (HOS-2185 T-055, spec 6.4 and 8).
 *
 * Flow: "Vincular" asks the API for a single-use code, the island shows it (and
 * the `wa.me` deep link when the API has one) with a countdown, and polls the
 * link status until the owner sends the code from their phone, then flips to
 * "linked". An expired code offers a new one. "Desvincular" asks first.
 *
 * Hospeda's assistant number is shown as text with a copy button, both while
 * linking and once linked, so the owner can find the chat again without the
 * `wa.me` link (HOS-3236). Nothing is rendered for it when the API has no
 * number configured.
 *
 * Per-user data is read in the browser, so the Astro page stays session-blind.
 * When the assistant's feature flag is off the island renders nothing.
 *
 * Accessibility: the countdown is NOT a live region (it would announce every
 * second); one polite region announces only the meaningful changes (waiting,
 * expired, linked, unlinked). After an unlink, focus moves to "Vincular".
 *
 * Hydration: `client:visible` (it sits below the AI assistants panel).
 */

import type { WhatsAppLinkCodeResponse, WhatsAppLinkStatusResponse } from '@repo/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Button,
    CopyField,
    ErrorState,
    LinkButton,
    Section,
    Skeleton,
    useConfirm
} from '@/components/account/ui';
import { buildWhatsAppAssistantAddonUrl } from '@/lib/ai-assistants';
import { whatsappAssistantApi } from '@/lib/api/endpoints-protected-whatsapp-assistant';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';
import {
    POLL_INTERVAL_MS,
    remainingUntil,
    splitCountdown,
    TICK_INTERVAL_MS
} from './WhatsAppAssistantSection.helpers';
import styles from './WhatsAppAssistantSection.module.css';
import { WhatsAppUsage } from './WhatsAppUsage';

/** Props of {@link WhatsAppAssistantSection}. */
export interface WhatsAppAssistantSectionProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
}

type LoadState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | { readonly kind: 'disabled' }
    | { readonly kind: 'ready'; readonly status: WhatsAppLinkStatusResponse };

type ActionError = 'link' | 'unlink' | null;

/**
 * Account section to link and unlink the WhatsApp assistant.
 *
 * @example
 * ```astro
 * <WhatsAppAssistantSection client:visible locale={locale} />
 * ```
 */
export function WhatsAppAssistantSection({ locale }: WhatsAppAssistantSectionProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const { confirm: ask, confirmDialog } = useConfirm({ locale });

    const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
    const [pending, setPending] = useState<WhatsAppLinkCodeResponse | null>(null);
    const [nowMs, setNowMs] = useState<number>(() => Date.now());
    const [creating, setCreating] = useState(false);
    const [unlinking, setUnlinking] = useState(false);
    const [actionError, setActionError] = useState<ActionError>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [focusLink, setFocusLink] = useState(false);

    const mounted = useRef(true);
    const pollInFlight = useRef(false);
    const linkButton = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const remainingMs = pending ? remainingUntil({ expiresAt: pending.expiresAt, nowMs }) : 0;
    const expired = pending !== null && remainingMs === 0;
    const waiting = pending !== null && !expired;

    /** Reads the status. Returns it when linked so callers can react. */
    const refreshStatus = useCallback(async (): Promise<WhatsAppLinkStatusResponse | null> => {
        const result = await whatsappAssistantApi.getLinkStatus({});
        if (!mounted.current) return null;
        if (result.ok) {
            setLoad({ kind: 'ready', status: result.data });
            return result.data;
        }
        return null;
    }, []);

    const loadStatus = useCallback(async () => {
        setLoad({ kind: 'loading' });
        const result = await whatsappAssistantApi.getLinkStatus({});
        if (!mounted.current) return;
        if (result.ok) setLoad({ kind: 'ready', status: result.data });
        else setLoad({ kind: result.kind === 'disabled' ? 'disabled' : 'error' });
    }, []);

    useEffect(() => {
        void loadStatus();
    }, [loadStatus]);

    /** The owner sent the code: drop the pending code and announce it. */
    const markLinked = useCallback(() => {
        setPending(null);
        setNotice(
            t('account.aiAssistants.whatsapp.link.success', '¡Listo! Tu WhatsApp quedó vinculado.')
        );
    }, [t]);

    // Countdown tick: only while a code is valid.
    useEffect(() => {
        if (!waiting) return;
        const id = setInterval(() => setNowMs(Date.now()), TICK_INTERVAL_MS);
        return () => clearInterval(id);
    }, [waiting]);

    // Status polling: only while a code is valid; stops on linked, expiry and unmount.
    useEffect(() => {
        if (!waiting) return;
        const id = setInterval(() => {
            if (pollInFlight.current) return;
            pollInFlight.current = true;
            void refreshStatus()
                .then((status) => {
                    if (status?.linked) markLinked();
                })
                .finally(() => {
                    pollInFlight.current = false;
                });
        }, POLL_INTERVAL_MS);
        return () => clearInterval(id);
    }, [waiting, refreshStatus, markLinked]);

    // One last read at expiry: the code may have been sent just before it ran out.
    useEffect(() => {
        if (!expired) return;
        void refreshStatus().then((status) => {
            if (status?.linked) markLinked();
        });
    }, [expired, refreshStatus, markLinked]);

    // Focus "Vincular" once it exists after an unlink.
    useEffect(() => {
        if (focusLink && linkButton.current) {
            linkButton.current.focus();
            setFocusLink(false);
        }
    }, [focusLink]);

    async function createCode(): Promise<void> {
        setCreating(true);
        setActionError(null);
        setNotice(null);
        const result = await whatsappAssistantApi.createLinkCode();
        if (!mounted.current) return;
        setCreating(false);
        if (result.ok) {
            setPending(result.data);
            setNowMs(Date.now());
            return;
        }
        if (result.kind === 'disabled') {
            setLoad({ kind: 'disabled' });
        } else if (result.kind === 'already-linked') {
            await refreshStatus();
        } else {
            setActionError('link');
        }
    }

    async function unlink({
        status
    }: {
        readonly status: WhatsAppLinkStatusResponse;
    }): Promise<void> {
        setActionError(null);
        setNotice(null);
        const confirmed = await ask({
            title: t(
                'account.aiAssistants.whatsapp.unlink.confirmTitle',
                '¿Desvincular tu WhatsApp?'
            ),
            description: t(
                'account.aiAssistants.whatsapp.unlink.confirmBody',
                'El asistente deja de responderte desde ese número de inmediato. Podés volver a vincularlo cuando quieras.'
            ),
            confirmLabel: t('account.aiAssistants.whatsapp.unlink.confirm', 'Sí, desvincular'),
            cancelLabel: t('account.aiAssistants.whatsapp.unlink.cancel', 'Cancelar')
        });
        if (!confirmed) return;
        setUnlinking(true);
        const result = await whatsappAssistantApi.unlink();
        if (!mounted.current) return;
        setUnlinking(false);
        if (result.ok || result.kind === 'not-linked') {
            setLoad({
                kind: 'ready',
                status: { ...status, linked: false, phoneMasked: null, linkedAt: null }
            });
            setNotice(
                t('account.aiAssistants.whatsapp.unlink.success', 'Desvinculamos tu WhatsApp.')
            );
            setFocusLink(true);
            // The usage in `status` predates the unlink (HOS-2916): re-read it.
            // A failed read keeps the optimistic unlinked state above.
            await refreshStatus();
        } else if (result.kind === 'disabled') {
            setLoad({ kind: 'disabled' });
        } else {
            setActionError('unlink');
        }
    }

    if (load.kind === 'disabled') return null;

    const sectionProps = {
        title: t('account.aiAssistants.whatsapp.title', 'Asistente por WhatsApp'),
        description: t(
            'account.aiAssistants.whatsapp.description',
            'Consultá y gestioná tus avisos desde WhatsApp, con el mismo asistente de Hospeda.'
        ),
        helpId: 'section:aiassistants.whatsapp'
    } as const;

    if (load.kind === 'loading') {
        return (
            <Section {...sectionProps}>
                <Skeleton
                    locale={locale}
                    lines={2}
                />
                <span className={styles.visuallyHidden}>
                    {t(
                        'account.aiAssistants.whatsapp.loading',
                        'Cargando el estado de tu WhatsApp...'
                    )}
                </span>
            </Section>
        );
    }

    if (load.kind === 'error') {
        return (
            <Section {...sectionProps}>
                <ErrorState
                    locale={locale}
                    onRetry={loadStatus}
                    description={t(
                        'account.aiAssistants.whatsapp.errors.loadFailed',
                        'No pudimos cargar el estado de tu WhatsApp. Probá de nuevo.'
                    )}
                />
            </Section>
        );
    }

    const { status } = load;
    const { minutes, seconds } = splitCountdown({ remainingMs });
    const waUrl = pending?.waMeUrl ? resolveSafeExternalUrl(pending.waMeUrl) : undefined;
    const assistantPhone = pending?.assistantPhone ?? status.assistantPhone ?? null;
    const assistantPhoneLabel = t(
        'account.aiAssistants.whatsapp.assistantPhone.label',
        'Número del asistente de Hospeda'
    );
    const liveText =
        notice ??
        (expired
            ? t('account.aiAssistants.whatsapp.link.expired', 'El código venció. Generá uno nuevo.')
            : waiting
              ? t('account.aiAssistants.whatsapp.link.waiting', 'Esperando tu mensaje...')
              : '');

    return (
        <Section {...sectionProps}>
            <div className={styles.body}>
                {!status.hasAccess && (
                    <Alert
                        tone="info"
                        locale={locale}
                        title={t(
                            'account.aiAssistants.whatsapp.notInPlan.title',
                            'Tu plan no incluye el asistente por WhatsApp'
                        )}
                        action={
                            status.addonAvailable ? (
                                <LinkButton
                                    href={buildWhatsAppAssistantAddonUrl({ locale })}
                                    variant="secondary"
                                    size="sm"
                                >
                                    {t(
                                        'account.aiAssistants.whatsapp.notInPlan.cta',
                                        'Ver el complemento'
                                    )}
                                </LinkButton>
                            ) : undefined
                        }
                    >
                        {status.addonAvailable
                            ? t(
                                  'account.aiAssistants.whatsapp.notInPlan.body',
                                  'Podés sumarlo como complemento a tu plan.'
                              )
                            : t(
                                  'account.aiAssistants.whatsapp.notInPlan.bodyNoAddon',
                                  'Pasate a un plan que lo incluya para usarlo.'
                              )}
                    </Alert>
                )}

                {actionError && (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {actionError === 'link'
                            ? t(
                                  'account.aiAssistants.whatsapp.errors.linkFailed',
                                  'No pudimos generar el código. Probá de nuevo.'
                              )
                            : t(
                                  'account.aiAssistants.whatsapp.errors.unlinkFailed',
                                  'No pudimos desvincular tu WhatsApp. Probá de nuevo.'
                              )}
                    </Alert>
                )}

                {status.linked ? (
                    <>
                        <p className={styles.codeLabel}>
                            {t(
                                'account.aiAssistants.whatsapp.status.linked',
                                'Vinculado al número {{phone}}',
                                { phone: status.phoneMasked ?? '' }
                            )}
                        </p>
                        {status.linkedAt && (
                            <p className={styles.hint}>
                                {t(
                                    'account.aiAssistants.whatsapp.status.linkedSince',
                                    'Vinculado desde el {{date}}',
                                    { date: formatDate({ date: status.linkedAt, locale }) }
                                )}
                            </p>
                        )}
                        {assistantPhone && (
                            <CopyField
                                label={assistantPhoneLabel}
                                value={assistantPhone}
                                hint={t(
                                    'account.aiAssistants.whatsapp.assistantPhone.linked',
                                    'Escribile al asistente al {{phone}} desde tu WhatsApp vinculado.',
                                    { phone: assistantPhone }
                                )}
                                locale={locale}
                            />
                        )}
                        <div className={styles.actions}>
                            <Button
                                variant="danger-ghost"
                                loading={unlinking}
                                onClick={() => void unlink({ status })}
                            >
                                {t('account.aiAssistants.whatsapp.unlink.action', 'Desvincular')}
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        {!pending && (
                            <p className={styles.hint}>
                                {t(
                                    'account.aiAssistants.whatsapp.status.notLinked',
                                    'Todavía no vinculaste ningún número de WhatsApp.'
                                )}
                            </p>
                        )}

                        {waiting && pending && (
                            <>
                                <p className={styles.countdown}>
                                    {t(
                                        'account.aiAssistants.whatsapp.link.countdown',
                                        'Vence en {{minutes}}:{{seconds}}',
                                        { minutes, seconds }
                                    )}
                                </p>
                                {/* The one-tap deep link goes first: it is the simplest way
                                    to link. Copying the code to the number is the fallback. */}
                                {waUrl && (
                                    <div className={styles.actions}>
                                        <LinkButton
                                            href={waUrl}
                                            external
                                            locale={locale}
                                        >
                                            {t(
                                                'account.aiAssistants.whatsapp.link.openWhatsApp',
                                                'Abrir WhatsApp con el código'
                                            )}
                                        </LinkButton>
                                    </div>
                                )}
                                <p className={styles.hint}>
                                    {waUrl
                                        ? t(
                                              'account.aiAssistants.whatsapp.link.instructionsAlternative',
                                              'O mandá este código por WhatsApp a este número, desde el número que querés vincular. Solo sirve una vez.'
                                          )
                                        : t(
                                              'account.aiAssistants.whatsapp.link.instructions',
                                              'Mandá este código por WhatsApp desde el número que querés vincular. Solo sirve una vez.'
                                          )}
                                </p>
                                <CopyField
                                    label={t(
                                        'account.aiAssistants.whatsapp.link.codeLabel',
                                        'Tu código de vinculación'
                                    )}
                                    value={pending.code}
                                    locale={locale}
                                />
                                {assistantPhone && (
                                    <CopyField
                                        label={assistantPhoneLabel}
                                        value={assistantPhone}
                                        hint={t(
                                            'account.aiAssistants.whatsapp.assistantPhone.linking',
                                            'Mandale el código a este número.'
                                        )}
                                        locale={locale}
                                    />
                                )}
                            </>
                        )}

                        {status.hasAccess && (!pending || expired) && (
                            <div className={styles.actions}>
                                <Button
                                    ref={linkButton}
                                    loading={creating}
                                    onClick={() => void createCode()}
                                >
                                    {expired
                                        ? t(
                                              'account.aiAssistants.whatsapp.link.newCode',
                                              'Generar otro código'
                                          )
                                        : t(
                                              'account.aiAssistants.whatsapp.link.action',
                                              'Vincular WhatsApp'
                                          )}
                                </Button>
                            </div>
                        )}

                        {!pending && (
                            <p className={styles.hint}>
                                {t(
                                    'account.aiAssistants.whatsapp.link.relinkNote',
                                    'Si cambiás de número, desvinculá el actual y vinculá el nuevo con un código nuevo.'
                                )}
                            </p>
                        )}
                    </>
                )}

                <p
                    className={styles.live}
                    aria-live="polite"
                    aria-atomic="true"
                >
                    {liveText}
                </p>

                <WhatsAppUsage
                    locale={locale}
                    status={status}
                />
            </div>
            {confirmDialog}
        </Section>
    );
}
