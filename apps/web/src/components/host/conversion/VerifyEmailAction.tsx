/**
 * @file VerifyEmailAction.tsx
 * @description Sends the verification email again, and it brings the owner back to the proposal
 * (HOS-55).
 */

import { useRef, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { resendVerificationEmail } from '@/lib/auth-client';
import { buildAuthContinuePath } from '@/lib/auth-continue';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './Conversion.module.css';
import { CONVERSION_ROOT } from './conversion-texts';

/**
 * The button to send it, and what happened.
 *
 * @param props.email - The email of the account
 * @param props.locale - Page locale
 */
export function VerifyEmailAction({
    email,
    locale
}: {
    readonly email: string;
    readonly locale: SupportedLocale;
}) {
    const { t } = createTranslations(locale);
    const root = `${CONVERSION_ROOT}.notice.verify`;
    const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
    const isBusy = useRef(false);

    async function send(): Promise<void> {
        if (isBusy.current) return;
        isBusy.current = true;
        setState('sending');
        const { pathname, origin } = window.location;
        const back = buildAuthContinuePath({
            locale,
            destination: { kind: 'internal', path: pathname }
        });
        try {
            const result = await resendVerificationEmail({
                email,
                callbackURL: new URL(back, origin).href
            });
            setState(result.error ? 'error' : 'sent');
        } catch {
            setState('error');
        } finally {
            isBusy.current = false;
        }
    }

    return (
        <div className={styles.status}>
            <Button
                variant="secondary"
                loading={state === 'sending'}
                onClick={() => void send()}
            >
                {t(`${root}.send`)}
            </Button>
            {/* The warning it lives in announces it. */}
            {state === 'sent' || state === 'error' ? (
                <p className={styles.text}>{t(`${root}.${state}`, undefined, { email })}</p>
            ) : null}
        </div>
    );
}
