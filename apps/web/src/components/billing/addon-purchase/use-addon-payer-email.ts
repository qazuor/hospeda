import { useEffect, useState } from 'react';
import { useRememberedPayerEmail } from '@/lib/billing/use-remembered-payer-email';

/**
 * HOS-2616: the payer email of the purchase screen. The email declared on the last approved
 * charge prefills it until the payer types another one or asks to change it. It is declared,
 * never confirmed.
 *
 * @param input.accountEmail - The signed-in account's email, the default.
 */
export function useAddonPayerEmail(input: { readonly accountEmail: string }) {
    const [payerEmail, setPayerEmail] = useState(input.accountEmail);
    const { rememberedEmail } = useRememberedPayerEmail();
    const [usingRememberedEmail, setUsingRememberedEmail] = useState(false);
    const [payerEmailEdited, setPayerEmailEdited] = useState(false);
    useEffect(() => {
        if (!rememberedEmail || payerEmailEdited) return;
        setPayerEmail(rememberedEmail);
        setUsingRememberedEmail(true);
    }, [rememberedEmail, payerEmailEdited]);
    return {
        payerEmail,
        usingRememberedEmail,
        /** The payer typed an email. */
        change: (value: string) => {
            setPayerEmailEdited(true);
            setPayerEmail(value);
        },
        /** The payer asked to use another email than the remembered one. */
        useAnother: () => {
            setPayerEmailEdited(true);
            setUsingRememberedEmail(false);
        }
    };
}
