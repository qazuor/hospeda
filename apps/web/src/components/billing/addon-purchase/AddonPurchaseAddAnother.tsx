import type { AddonPurchaseReadResponseSchema } from '@repo/schemas';
import type { z } from 'zod';
import { buttonClassName } from '@/components/account/ui/button-class';
import {
    ADDON_STORE_PATH,
    addAnotherOfferedFor
} from '@/lib/billing/addon-purchase-return-actions';
import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/**
 * «Agregar otro complemento» under a terminal purchase outcome (HOS-2698). Links to the
 * Complementos tab WITHOUT the `?compra=` param, which is what brings the purchase sections
 * back. Renders nothing while the purchase is still settling or when a retry action applies.
 */
export function AddonPurchaseAddAnother(input: {
    readonly view: string;
    readonly read: z.infer<typeof AddonPurchaseReadResponseSchema> | null;
    readonly locale: SupportedLocale;
    readonly t: ReturnType<typeof createTranslations>['t'];
}) {
    if (!addAnotherOfferedFor({ view: input.view, read: input.read })) return null;
    return (
        <a
            className={buttonClassName({ variant: 'secondary', size: 'md' })}
            data-testid="addon-return-add-another"
            href={buildUrl({ locale: input.locale, path: ADDON_STORE_PATH })}
        >
            {input.t('billing.addonPurchase.returnActions.addAnother')}
        </a>
    );
}
