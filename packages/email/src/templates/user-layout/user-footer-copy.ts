/**
 * The copy of the USER email footer, per locale (HOS-3050).
 *
 * The footer used to be Spanish only, so an English or Portuguese mail ended in a
 * Spanish band with `/es/` links. A mail that declares a `locale` now gets this
 * copy and its own-site links under `/{locale}/`; a mail that declares none keeps
 * `es` and is rendered exactly as before. The help articles listed under
 * "Preguntas frecuentes" are the one thing that stays Spanish: the help center
 * itself only exists in Spanish, so the list is hidden for `en` and `pt` rather than
 * mixing Spanish titles into a mail written in another language.
 *
 * @module templates/user-layout/user-footer-copy
 */

import type { EmailAccountLink } from '@repo/schemas';

/** Locales the user footer is written in. */
export type EmailFooterLocale = 'es' | 'en' | 'pt';

/** Default locale: what every mail that declares none renders. */
export const EMAIL_FOOTER_DEFAULT_LOCALE: EmailFooterLocale = 'es';

/** Every string the footer shows, for one locale. */
export interface EmailFooterCopy {
    /** Alt text of the header tagline image; `null` hides it (the image is Spanish only). */
    readonly taglineAlt: string | null;
    readonly helpHeading: string;
    readonly helpCenter: string;
    readonly publicFaq: string;
    readonly contact: string;
    readonly faqHeading: string;
    /** Whether the help-article list is shown: the articles only exist in Spanish. */
    readonly showHelpArticles: boolean;
    readonly channelsHeading: string;
    readonly securityTitle: string;
    readonly securityText: string;
    readonly webTitle: string;
    readonly webText: string;
    readonly contactTitle: string;
    readonly trustSupport: string;
    readonly trustPayments: string;
    readonly trustFees: string;
    readonly socialAlt: {
        readonly instagram: string;
        readonly facebook: string;
        readonly x: string;
    };
    readonly whyYouGetIt: string;
    readonly preferences: string;
    readonly accountLinks: Readonly<Record<EmailAccountLink, string>>;
}

/** The footer copy of each locale. `es` is the pre-HOS-3050 text, byte for byte. */
export const EMAIL_FOOTER_COPY: Readonly<Record<EmailFooterLocale, EmailFooterCopy>> = {
    es: {
        taglineAlt: 'Descubrí el Litoral',
        helpHeading: '¿Necesitás ayuda?',
        helpCenter: 'Centro de ayuda',
        publicFaq: 'Preguntas frecuentes',
        contact: 'Contacto',
        faqHeading: 'Preguntas frecuentes',
        showHelpArticles: true,
        channelsHeading: 'Nuestros canales',
        securityTitle: 'Seguridad',
        securityText: 'Nunca te vamos a pedir tu contraseña ni los datos de tu tarjeta por correo.',
        webTitle: 'Web',
        webText: 'Alojamientos, destinos y experiencias del Litoral',
        contactTitle: 'Contacto',
        trustSupport: 'Soporte local en español',
        trustPayments: 'Pagos seguros',
        trustFees: 'Sin comisiones ocultas',
        socialAlt: {
            instagram: 'Hospeda en Instagram',
            facebook: 'Hospeda en Facebook',
            x: 'Hospeda en X'
        },
        whyYouGetIt: 'Recibís este correo porque tenés una cuenta en Hospeda.',
        preferences: 'Elegí qué correos recibís',
        accountLinks: { publications: 'Gestioná tus publicaciones', account: 'Gestioná tu cuenta' }
    },
    en: {
        taglineAlt: null,
        helpHeading: 'Need help?',
        helpCenter: 'Help center',
        publicFaq: 'Frequently asked questions',
        contact: 'Contact',
        faqHeading: 'Frequently asked questions',
        showHelpArticles: false,
        channelsHeading: 'Our channels',
        securityTitle: 'Security',
        securityText: 'We will never ask for your password or card details by email.',
        webTitle: 'Web',
        webText: 'Stays, destinations and experiences of the Litoral',
        contactTitle: 'Contact',
        trustSupport: 'Local support in Spanish',
        trustPayments: 'Secure payments',
        trustFees: 'No hidden fees',
        socialAlt: {
            instagram: 'Hospeda on Instagram',
            facebook: 'Hospeda on Facebook',
            x: 'Hospeda on X'
        },
        whyYouGetIt: 'You receive this email because you have an account on Hospeda.',
        preferences: 'Choose which emails you receive',
        accountLinks: { publications: 'Manage your listings', account: 'Manage your account' }
    },
    pt: {
        taglineAlt: null,
        helpHeading: 'Precisa de ajuda?',
        helpCenter: 'Central de ajuda',
        publicFaq: 'Perguntas frequentes',
        contact: 'Contato',
        faqHeading: 'Perguntas frequentes',
        showHelpArticles: false,
        channelsHeading: 'Nossos canais',
        securityTitle: 'Segurança',
        securityText: 'Nunca vamos pedir a sua senha nem os dados do seu cartão por e-mail.',
        webTitle: 'Web',
        webText: 'Hospedagens, destinos e experiências do Litoral',
        contactTitle: 'Contato',
        trustSupport: 'Suporte local em espanhol',
        trustPayments: 'Pagamentos seguros',
        trustFees: 'Sem taxas ocultas',
        socialAlt: {
            instagram: 'Hospeda no Instagram',
            facebook: 'Hospeda no Facebook',
            x: 'Hospeda no X'
        },
        whyYouGetIt: 'Você recebe este e-mail porque tem uma conta na Hospeda.',
        preferences: 'Escolha quais e-mails você recebe',
        accountLinks: { publications: 'Gerencie seus anúncios', account: 'Gerencie sua conta' }
    }
};

/**
 * Moves an own-site URL from the Spanish section to the recipient's.
 *
 * @param input.url - An absolute own-site URL whose first path segment is the locale.
 * @param input.locale - The recipient's locale.
 * @returns The same URL under `/{locale}/`; unchanged for `es` or a URL without `/es/`.
 */
export function localizeEmailSiteUrl(input: {
    readonly url: string;
    readonly locale: EmailFooterLocale;
}): string {
    return input.url.replace(/^(https?:\/\/[^/]+)\/es\//, `$1/${input.locale}/`);
}
