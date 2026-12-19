import { useEffect, useMemo, useState } from 'react';
import { Alert, type AlertTone } from '@/components/account/ui/Alert';
import { TextLink } from '@/components/account/ui/TextLink';
import type { CapVertical } from '@/lib/billing/addon-cap-offer';
import { withLimitAddonOffer } from '@/lib/billing/limit-addon-offer';
import {
    buildLimitReachedPayloadFromDetails,
    type LimitReachedToastPayload
} from '@/lib/billing-limit-error';
import type { SupportedLocale } from '@/lib/i18n';
import styles from './LimitAddonOfferAlert.module.css';

function stringDetail(details: unknown, key: string): string | undefined {
    if (!details || typeof details !== 'object' || !(key in details)) return undefined;
    const value = (details as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
}

function numberDetail(details: unknown, key: string): number | undefined {
    if (!details || typeof details !== 'object' || !(key in details)) return undefined;
    const value = (details as Record<string, unknown>)[key];
    return typeof value === 'number' ? value : undefined;
}

/** Inline limit notice with an immediate plan action and an optional catalog add-on. */
export function LimitAddonOfferAlert(input: {
    readonly locale: SupportedLocale;
    readonly details: unknown;
    readonly vertical?: CapVertical;
    readonly message?: string;
    readonly tone?: AlertTone;
}) {
    const { locale, details, vertical, message, tone = 'warning' } = input;
    const limitKey = stringDetail(details, 'limitKey');
    const currentCount = numberDetail(details, 'currentCount');
    const maxAllowed = numberDetail(details, 'maxAllowed');
    const normalizedDetails = useMemo(
        () => ({ limitKey, currentCount, maxAllowed }),
        [limitKey, currentCount, maxAllowed]
    );
    const planPayload = useMemo(
        () => buildLimitReachedPayloadFromDetails({ details: normalizedDetails, locale }),
        [normalizedDetails, locale]
    );
    const resolutionKey = `${locale}|${vertical ?? ''}|${limitKey ?? ''}`;
    const [resolved, setResolved] = useState<{
        readonly key: string;
        readonly payload: LimitReachedToastPayload;
    } | null>(null);

    useEffect(() => {
        let alive = true;
        setResolved(null);
        void withLimitAddonOffer({
            payload: planPayload,
            details: normalizedDetails,
            locale,
            vertical
        }).then((payload) => {
            if (alive) setResolved({ key: resolutionKey, payload });
        });
        return () => {
            alive = false;
        };
    }, [normalizedDetails, planPayload, locale, vertical, resolutionKey]);

    const payload = resolved?.key === resolutionKey ? resolved.payload : planPayload;
    return (
        <Alert
            locale={locale}
            tone={tone}
            action={
                <span className={styles.actions}>
                    <TextLink href={payload.action.href}>{payload.action.label}</TextLink>
                    {payload.secondaryAction ? (
                        <TextLink href={payload.secondaryAction.href}>
                            {payload.secondaryAction.label}
                        </TextLink>
                    ) : null}
                </span>
            }
        >
            {message ?? payload.message}
        </Alert>
    );
}
