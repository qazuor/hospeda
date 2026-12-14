/**
 * HOS-3021: the Mi suscripcion card for a refused creation shows the notice of each email cause,
 * with the field, «Probar de nuevo» and «Cancelar este intento», in the three locales.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingAuthorizationActions } from '@/components/account/PendingAuthorizationActions.client';

const subscriptionId = '123e4567-e89b-42d3-a456-426614172728';
const billingOptionId = '123e4567-e89b-42d3-a456-426614170001';

const props = {
    subscriptionId,
    view: 'unavailable' as const,
    resumeHref: null,
    cancellable: true,
    whatsappHref: 'https://wa.me/5493442000000',
    deadline: null,
    planName: 'Silver',
    startAgainHref: '/es/suscriptores/'
};

function rejection(cause: 'PAYER_EMAIL_NOT_ACCEPTED' | 'PAYER_SITE_MISMATCH') {
    return { cause, payerEmail: 'probe@example.test', billingOptionId };
}

/** The page-reload delay `scheduleSubscriptionRefresh` uses by default. */
const RELOAD_DELAY_MS = 2500;

/**
 * Swallows the page-reload timer the card schedules on mount. A real 2.5 s timer
 * outlives a short test file and fires after jsdom is torn down ("window is not
 * defined"), which vitest counts as a failed run.
 */
const spyOnReloadTimer = () => {
    const realSetTimeout = window.setTimeout.bind(window);
    return vi
        .spyOn(window, 'setTimeout')
        .mockImplementation(((handler: TimerHandler, delay?: number, ...rest: unknown[]) =>
            delay === RELOAD_DELAY_MS
                ? 0
                : realSetTimeout(handler, delay, ...rest)) as typeof window.setTimeout);
};

beforeEach(() => {
    spyOnReloadTimer();
    vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('TEST:3021:5 the card shows the email-not-accepted notice, mentioning `+` only for a `+` email', () => {
    it.each([
        ['es', 'Mercado Pago no aceptó el email', 'emails con «+»', 'sin el alias'],
        [
            'en',
            'Mercado Pago did not accept the email',
            'emails containing «+»',
            'without the alias'
        ],
        ['pt', 'Mercado Pago não aceitou o e-mail', 'e-mails com «+»', 'sem o alias']
    ] as const)('%s: title, `+` explanation, field, retry and cancel', (locale, title, plus, alias) => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                locale={locale}
                rejection={{
                    ...rejection('PAYER_EMAIL_NOT_ACCEPTED'),
                    payerEmail: 'probe+tag@example.test'
                }}
            />
        );

        // Assert
        const notice = screen.getByTestId('my-subscription-pending-rejection');
        expect(notice.dataset.cause).toBe('PAYER_EMAIL_NOT_ACCEPTED');
        expect(notice.textContent).toContain(title);
        expect(notice.textContent).toContain(plus);
        expect(notice.textContent).toContain(alias);
        expect(screen.getByTestId('my-subscription-pending-retry-email')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-retry')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();
    });
});

describe('TEST:3021:13 the card keeps the neutral text for an email without `+`', () => {
    it.each([
        ['es', 'Escribí el email de tu cuenta de Mercado Pago y probá de nuevo.'],
        ['en', 'Enter the email of your Mercado Pago account and try again.'],
        ['pt', 'Digite o e-mail da sua conta do Mercado Pago e tente de novo.']
    ] as const)('%s: no `+` sentence, with or without a known email', (locale, neutral) => {
        // Act
        const known = render(
            <PendingAuthorizationActions
                {...props}
                locale={locale}
                rejection={rejection('PAYER_EMAIL_NOT_ACCEPTED')}
            />
        );
        const withEmail = screen.getByTestId('my-subscription-pending-rejection').textContent;
        known.unmount();
        render(
            <PendingAuthorizationActions
                {...props}
                locale={locale}
                rejection={{ ...rejection('PAYER_EMAIL_NOT_ACCEPTED'), payerEmail: null }}
            />
        );
        const unknown = screen.getByTestId('my-subscription-pending-rejection').textContent;

        // Assert
        for (const text of [withEmail, unknown]) {
            expect(text).toContain(neutral);
            expect(text).not.toContain('«+»');
        }
    });
});

describe('TEST:3021:6 the card shows the other-country notice for a site mismatch', () => {
    it.each([
        ['es', 'Ese email es de una cuenta de otro país', 'Mercado Pago Argentina'],
        ['en', 'That email is from an account in another country', 'Mercado Pago Argentina'],
        ['pt', 'Esse e-mail é de uma conta de outro país', 'Mercado Pago Argentina']
    ] as const)('%s: its own title and body, with the field, retry and cancel', (locale, title, argentina) => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                locale={locale}
                rejection={rejection('PAYER_SITE_MISMATCH')}
            />
        );

        // Assert
        const notice = screen.getByTestId('my-subscription-pending-rejection');
        expect(notice.dataset.cause).toBe('PAYER_SITE_MISMATCH');
        expect(notice.textContent).toContain(title);
        expect(notice.textContent).toContain('probe@example.test');
        expect(notice.textContent).toContain(argentina);
        expect(notice.textContent).not.toContain('«+»');
        expect(screen.getByTestId('my-subscription-pending-retry-email')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-retry')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();
    });
});

describe('TEST:3021:7 the card retry field warns about `+`', () => {
    it('shows the warning for a `+` email and hides it for one without', () => {
        // Arrange
        render(
            <PendingAuthorizationActions
                {...props}
                locale="es"
                rejection={{
                    ...rejection('PAYER_EMAIL_NOT_ACCEPTED'),
                    payerEmail: 'a+b@gmail.com'
                }}
            />
        );
        const warning = screen.getByTestId('my-subscription-pending-retry-plus-warning');
        expect(warning.parentElement?.getAttribute('aria-live')).toBe('polite');
        expect(
            screen
                .getByTestId('my-subscription-pending-retry-email')
                .getAttribute('aria-describedby')
                ?.split(/\s+/)
        ).toContain(warning.parentElement?.id);

        // Act
        fireEvent.change(screen.getByTestId('my-subscription-pending-retry-email'), {
            target: { value: 'ab@gmail.com' }
        });

        // Assert
        expect(screen.queryByTestId('my-subscription-pending-retry-plus-warning')).toBeNull();
    });
});
