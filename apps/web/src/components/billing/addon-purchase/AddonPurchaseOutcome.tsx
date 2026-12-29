import type { AddonPurchaseReadResponseSchema } from '@repo/schemas';
import type { z } from 'zod';
import { getAddonName } from '@/lib/billing/addon-purchase';
import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import { PurchaseStatusPanel } from '../PurchaseStatusPanel';
import styles from './AddonPurchase.module.css';
import { AddonPurchaseAddAnother } from './AddonPurchaseAddAnother';
import { AddonPurchaseReturnActions } from './AddonPurchaseReturnActions';

type Translate = ReturnType<typeof createTranslations>['t'];

/** The purchase-screen views that tell how a purchase ended (or is still settling). */
export type AddonPurchaseOutcomeView = 'PROCESSING' | 'ACTIVE' | 'CLOSED';

const KEY = 'billing.addonPurchase.outcome';
const TITLE_KEYS = {
    PROCESSING: `${KEY}.processingTitle`,
    CLOSED: `${KEY}.closedTitle`
} as const;

/**
 * The end of an add-on purchase, as one status card: still being confirmed, active, or closed
 * without activating, with the actions that apply. The copy keys of the message are decided by
 * the caller (`processingCopyKey`, `closedCopyKey`).
 */
export function AddonPurchaseOutcome(input: {
    readonly view: AddonPurchaseOutcomeView;
    /** The purchased add-on, when the catalog lists it; names it in the success title. */
    readonly addon: { readonly slug: string; readonly name: string } | undefined;
    /** Copy key of the processing line. */
    readonly processingKey: string;
    /** Whether the screen stopped waiting for the purchase to settle. */
    readonly waitEnded: boolean;
    /** Error of the last read while processing, if any. */
    readonly pollError: string | null;
    /** Copy key of the closed line. */
    readonly closedKey: string;
    readonly read: z.infer<typeof AddonPurchaseReadResponseSchema> | null;
    readonly defaultEmail: string;
    readonly locale: SupportedLocale;
    readonly navigateToCheckout?: (url: string) => void;
    readonly t: Translate;
}) {
    const { t, view, addon } = input;
    const title =
        view === 'ACTIVE'
            ? addon
                ? t(`${KEY}.activeTitle`, undefined, {
                      name: getAddonName({ offer: { ...addon, description: null }, t })
                  })
                : t(`${KEY}.activeTitleGeneric`)
            : t(TITLE_KEYS[view]);
    return (
        <PurchaseStatusPanel
            title={title}
            confirmed={view === 'ACTIVE'}
            data-testid="addon-purchase-status"
        >
            {view === 'ACTIVE' && (
                <p data-testid="addon-purchase-active">{t(`${KEY}.activeBody`)}</p>
            )}
            {view === 'CLOSED' && <p data-testid="addon-purchase-closed">{t(input.closedKey)}</p>}
            {view === 'PROCESSING' && (
                <p
                    data-testid="addon-purchase-processing"
                    data-exhausted={input.waitEnded ? 'true' : 'false'}
                >
                    {t(input.processingKey)}
                </p>
            )}
            {view === 'PROCESSING' && input.pollError && (
                <p
                    role="alert"
                    className={styles.error}
                >
                    {input.pollError}
                </p>
            )}
            <AddonPurchaseAddAnother
                view={view}
                read={input.read}
                locale={input.locale}
                t={t}
            />
            <AddonPurchaseReturnActions
                view={view}
                read={input.read}
                defaultEmail={input.defaultEmail}
                locale={input.locale}
                navigateToCheckout={input.navigateToCheckout}
                t={t}
            />
        </PurchaseStatusPanel>
    );
}
