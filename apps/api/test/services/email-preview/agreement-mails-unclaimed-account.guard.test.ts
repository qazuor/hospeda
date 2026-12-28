/**
 * AC-18.10 (HOS-3368): no mail an agreement can send leads an unclaimed customer into My account.
 *
 * It walks EVERY template of the production outbox registry. A new one fails here until it is
 * declared: with a payload, and then it is rendered for an unclaimed account, or with the reason
 * why no agreement customer can receive it.
 *
 * What it does not see: a mail sent outside the outbox, and a producer that never says
 * `accountUnclaimed`. For the before-cancel family the latter is covered over every kind by
 * `agreement-attempt-cancelled-notice.test.ts`.
 */
import type { EmailOutboxRow } from '@repo/db';
import { renderEmailBodies } from '@repo/email';
import { buildEmailCatalogLayout, findEmailCatalogEntry } from '@repo/notifications';
import { describe, expect, it } from 'vitest';
import { buildOutboxRendererRegistry } from '../../../src/services/email-outbox/outbox-renderer-registry.js';
import { buildEmailPreviewDeps } from '../../../src/services/email-preview/email-preview-deps.js';

const SITE = 'https://hospeda.com.ar';
const base = { subscriptionId: '00000000-0000-4000-8000-000000003368', locale: 'es' };
const agreement = {
    tradeName: 'Costa del Río',
    lines: [{ vertical: 'accommodation', planName: 'Plan a medida' }]
};
const suspended = {
    tradeName: 'Costa del Río',
    lines: [
        {
            vertical: 'accommodation',
            planName: 'Plan a medida',
            touristVipLost: false,
            oneTimeAddons: []
        }
    ]
};
const END = '2027-01-26T15:00:00.000Z';
const DAY = '2027-01-10';

/** Every mail about an agreement, its account included, with what its producer sends. */
const AGREEMENT_MAILS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
    'account.claim-invite': {
        locale: 'es',
        inviteId: 'aaaaaaaa-0354-4000-8000-000000000001',
        name: null,
        expiresAt: END,
        listingNames: [],
        reminder: false,
        agreementActive: true
    },
    'billing.access-ending': { ...base, agreement, serviceEndsAt: END, daysRemaining: 5 },
    'billing.agreement-confirmed': {
        ...base,
        agreement,
        amountMinor: 4_500_000,
        cycle: 'monthly',
        paymentMethod: 'CARD'
    },
    'billing.agreement-features-added': {
        locale: 'es',
        tradeName: 'Costa del Río',
        lines: [
            {
                vertical: 'accommodation',
                additions: [{ kind: 'FEATURE', label: 'Estadísticas avanzadas', value: null }]
            }
        ]
    },
    'billing.agreement-link-used': { ...base, agreement, authorizedOn: DAY },
    'billing.arrears-suspension': { ...base, agreement: suspended, paymentMethod: 'CARD' },
    'billing.attempt-cancelled-cancel': { ...base, agreement },
    'billing.attempt-replaced-cancel': { ...base, agreement },
    'billing.before-cancel': { ...base, agreement },
    'billing.chargeback-suspension': {
        ...base,
        agreement: suspended,
        chargedBackPayment: { amountMinor: 4_500_000, currency: 'ARS', chargedOn: DAY }
    },
    'billing.closed-subscription-authorization-cancel': { ...base, agreement },
    'billing.direct-cancellation': { ...base, agreement },
    'billing.first-charge-declined-cancel': { ...base, agreement },
    'billing.grace-reminder': {
        ...base,
        agreement,
        graceEndsAt: END,
        daysBefore: 3,
        deadlinesVersion: 1,
        paymentMethod: 'CARD'
    },
    'billing.grace-started': { ...base, agreement, graceEndsAt: END },
    'billing.manual-installment-opened': {
        ...base,
        manualPaymentId: '00000000-0000-4000-8000-000000003369',
        agreement,
        amountMinor: 4_500_000,
        currency: 'ARS',
        lastPayableDay: DAY,
        howToPay: null,
        firstInstallment: true
    },
    'billing.paid-after-cancellation': {
        ...base,
        agreement,
        serviceEndsAt: END,
        recurringAddonsCut: false
    },
    'billing.payment-credited': {
        subscriptionId: base.subscriptionId,
        paymentId: '00000000-0000-4000-8000-000000003370',
        planName: null,
        amountMinor: 4_500_000,
        currency: 'ARS',
        receiptId: '00000000-0000-4000-8000-000000003371',
        receiptNumber: 42
    },
    'billing.renewal-upcoming': {
        ...base,
        agreement,
        renewalDate: DAY,
        daysBefore: 5,
        paymentMethod: 'CARD'
    },
    'billing.revocation-cancel': { ...base, agreement },
    'billing.scheduled-cancellation': { ...base, agreement, serviceEndsAt: END },
    'billing.signup-declined': {
        ...base,
        agreement,
        declineReason: null,
        successionPredecessor: false
    },
    'billing.signup-incomplete': {
        ...base,
        agreement,
        paymentMethod: 'CARD',
        windowEndsAt: END
    }
};

const STAFF = 'staff reads it, never the customer';
const ADDON = 'an agreement sells no add-on of its own (D20)';
const ORDINARY = 'only an ordinary subscription, which needs a login to exist';
const NO_TRIAL = 'an agreement has no trial';
const LISTING = 'about a listing, a partner or a venue guest, not about the agreement';
const PERSONAL = 'about something a person did, or was asked, inside their account';

/** Every other template, and why the customer of an agreement does not get it from it. */
const NOT_AGREEMENT_MAILS: Readonly<Record<string, string>> = {
    'account.claim-operator': STAFF,
    'billing.duplicate-charge-detected': STAFF,
    'billing.manual-installment-unpaid': STAFF,
    'billing.mark-escalated': STAFF,
    'billing.provider-watch-alert': STAFF,
    'billing.reconciliation-summary': STAFF,
    'billing.revocation-refund-failed': STAFF,
    'billing.addon-authorization-expired-cancel': ADDON,
    'billing.addon-cancelled': ADDON,
    'billing.addon-listing-purged-cancel': ADDON,
    'billing.late-payment-refunded': ADDON,
    'billing.one-time-addon-activated': ADDON,
    'billing.redundant-addons-notice': ADDON,
    'billing.courtesy-revoked': ORDINARY,
    'billing.permanent-grant-addon-cancel': ORDINARY,
    'billing.permanent-grant-cancel': ORDINARY,
    'billing.plan-migration-announced': ORDINARY,
    'billing.plan-migration-cancelled': ORDINARY,
    'billing.plan-migration-upcoming': ORDINARY,
    'billing.promo-ending': ORDINARY,
    'billing.signup-confirmed': ORDINARY,
    'billing.succession-predecessor-cancel': ORDINARY,
    'billing.successor-cut-cancel': ORDINARY,
    'billing.tourist-vip-inherited-cancel': ORDINARY,
    'billing.trial-lapsed-packs-cancelled': NO_TRIAL,
    trial_ending_10d: NO_TRIAL,
    trial_ending_2d: NO_TRIAL,
    trial_ending_5d: NO_TRIAL,
    trial_ending_today: NO_TRIAL,
    trial_win_back_15d: NO_TRIAL,
    trial_win_back_1d: NO_TRIAL,
    trial_win_back_30d: NO_TRIAL,
    trial_win_back_5d: NO_TRIAL,
    trial_win_back_60d: NO_TRIAL,
    ai_chat_quota_threshold: LISTING,
    'venue.guest-list-cancelled-by-guest': LISTING,
    'venue.guest-list-cancelled-by-venue': LISTING,
    'venue.guest-list-confirmed': LISTING,
    'verticals.listing-archived': LISTING,
    'verticals.listing-business-lines-changed': LISTING,
    'verticals.listing-content-edited-by-support': LISTING,
    'verticals.listing-fix-reported': LISTING,
    'verticals.listing-fix-requested': LISTING,
    'verticals.listing-moderated': LISTING,
    'verticals.listing-moderation-level-changed': LISTING,
    'verticals.listing-moderation-lifted': LISTING,
    'verticals.listing-purged': LISTING,
    'verticals.listing-restitution': LISTING,
    'verticals.listing-retention-before-archive': LISTING,
    'verticals.listing-retention-before-deletion': LISTING,
    'verticals.partner-application-rejected': LISTING,
    'verticals.partner-claim-notice': LISTING,
    'account.access-decided': PERSONAL,
    'account.access-requested': PERSONAL,
    'referral.progress': PERSONAL,
    'referral.reward-earned': PERSONAL,
    venue_event_changed: PERSONAL,
    venue_event_reminder: PERSONAL,
    venue_new_events_digest: PERSONAL,
    'verticals.price-alert-closed': PERSONAL
};

/** Links into the account that need a login. The receipt opens with its token alone (HOS-2765). */
function accountLinksOf(html: string): readonly string[] {
    return [...html.matchAll(/href="([^"]*)"/g)]
        .map((match) => new URL((match[1] ?? '').replaceAll('&amp;', '&'), SITE))
        .filter(({ pathname }) => /^\/[a-z]{2}\/(?:mi-cuenta|auth)(?:\/|$)/.test(pathname))
        .filter(
            ({ pathname, searchParams }) =>
                !(/^\/es\/mi-cuenta\/recibos\/[^/]+\/$/.test(pathname) && searchParams.get('t'))
        )
        .map(({ href }) => href);
}

const { outboxRenderer } = buildEmailPreviewDeps({ siteUrl: SITE });

/** The mail as it leaves, layout declarations included. */
async function sentHtml(input: {
    readonly template: string;
    readonly payload: Readonly<Record<string, unknown>>;
}): Promise<string> {
    const { template, payload } = input;
    const { react } = await outboxRenderer({
        row: {
            id: 'outbox-test',
            recipientUserId: '00000000-0000-4000-8000-000000003372',
            recipientEmail: 'customer@example.test',
            template,
            payload,
            createdAt: new Date('2026-12-26T12:00:00.000Z')
        } as EmailOutboxRow
    });
    const key = `outbox.${template}`;
    const entry = findEmailCatalogEntry({ key });
    const { html } = await renderEmailBodies({
        react,
        attribution: { medium: 'transactional', templateKey: key },
        layout: buildEmailCatalogLayout(entry ? { entry } : {})
    });
    return html;
}

describe('AC-18.10 the mails of an agreement for a customer who never activated the account', () => {
    it('declares every template of the production registry, once', () => {
        const declared = [...Object.keys(AGREEMENT_MAILS), ...Object.keys(NOT_AGREEMENT_MAILS)];

        expect(
            declared.sort(),
            'a new outbox mail: say here whether an agreement can send it'
        ).toEqual(Object.keys(buildOutboxRendererRegistry({ siteUrl: SITE })).sort());
    });

    it.each(
        Object.entries(AGREEMENT_MAILS)
    )('%s has no link into My account', async (template, payload) => {
        const flag = template === 'account.claim-invite' ? {} : { accountUnclaimed: true };

        const html = await sentHtml({ template, payload: { ...payload, ...flag } });

        expect(accountLinksOf(html)).toEqual([]);
    });

    it('sees the links it forbids: the same mail to a claimed account has them', async () => {
        for (const template of ['billing.payment-credited', 'billing.renewal-upcoming']) {
            const html = await sentHtml({
                template,
                payload: { ...AGREEMENT_MAILS[template], accountUnclaimed: false }
            });
            expect(accountLinksOf(html).length, template).toBeGreaterThan(0);
        }
        expect(accountLinksOf('<a href="/es/mi-cuenta/recibos/a/">x</a>')).toHaveLength(1);
        expect(accountLinksOf('<a href="/es/mi-cuenta/recibos/a/?t=k">x</a>')).toHaveLength(0);
    });
});
