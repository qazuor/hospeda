/**
 * InlineVerifiedCell: inline editable "Verificado" (isVerified) cell for the
 * accommodation (SPEC-291), venue and experience (HOS-3048) lists.
 *
 * Renders a Radix `Switch` gated by `permission`. Toggling POSTs `{ isVerified }` to
 * the entity's dedicated `POST /:id/verify` admin endpoint through the injected
 * `useVerifyMutation` (the accommodation one by default), then surfaces a
 * success/error toast. Users lacking the permission see the read-only `BooleanCell`.
 *
 * Unlike {@link InlineFeaturedCell} the mutation is not the generic PATCH:
 * `isVerified`/`verifiedAt`/`verifiedById` are server-managed and set exclusively
 * by the dedicated verify endpoint.
 */

import type { TranslationKey } from '@repo/i18n';
import type { PermissionEnum } from '@repo/schemas';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { BooleanCell } from '@/components/table/cells/BooleanCell';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/ToastProvider';
import { useVerifyAccommodationMutation } from '@/features/accommodations/hooks/useAccommodationQuery';
import { useTranslations } from '@/hooks/use-translations';
import { adminLogger } from '@/utils/logger';

/**
 * Props for {@link InlineVerifiedCell}. RO-RO pattern.
 */
export interface InlineVerifiedCellProps {
    /** Accommodation ID being edited (passed to the verify mutation). */
    readonly entityId: string;
    /** Human-readable accommodation name, interpolated into the success toast. */
    readonly entityName: string;
    /** Current verified state. */
    readonly checked: boolean;
    /** Permission required to edit. Without it the cell is read-only. */
    readonly permission: PermissionEnum;
    /**
     * Verify mutation of the entity (HOS-3048). Defaults to the accommodation one, so the
     * accommodations list keeps working unchanged; venues and experiences pass their own.
     */
    readonly useVerifyMutation?: InlineVerifyMutationHook;
    /** Entity key used in the error toast (`admin-entities.entities.<key>.singular`). */
    readonly entityKey?: 'accommodation' | 'venue' | 'experience';
}

/** The slice of a TanStack mutation the cell needs. */
export interface InlineVerifyMutationLike {
    readonly mutateAsync: (input: { isVerified: boolean }) => Promise<unknown>;
    readonly isPending: boolean;
}

/** A hook returning the verify mutation of one entity row. */
export type InlineVerifyMutationHook = (entityId: string) => InlineVerifyMutationLike;

/**
 * Inline editable verified toggle for the accommodation, venue and experience lists.
 */
export function InlineVerifiedCell({
    entityId,
    entityName,
    checked,
    permission,
    useVerifyMutation = useVerifyAccommodationMutation,
    entityKey = 'accommodation'
}: InlineVerifiedCellProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const mutation = useVerifyMutation(entityId);

    const handleChange = async (next: boolean) => {
        try {
            await mutation.mutateAsync({ isVerified: next });
            addToast({
                message: t(
                    next
                        ? 'admin-entities.messages.verifiedOn'
                        : 'admin-entities.messages.verifiedOff',
                    { name: entityName }
                ),
                variant: 'success'
            });
        } catch (error) {
            adminLogger.error('[InlineVerifiedCell] Failed to toggle isVerified', {
                id: entityId,
                error
            });
            addToast({
                message: t('admin-entities.messages.error.update', {
                    entity: t(`admin-entities.entities.${entityKey}.singular` as TranslationKey)
                }),
                variant: 'error'
            });
        }
    };

    return (
        <PermissionGate
            permissions={[permission]}
            fallback={<BooleanCell value={checked} />}
        >
            <div className="flex items-center">
                <Switch
                    checked={checked}
                    disabled={mutation.isPending}
                    onCheckedChange={handleChange}
                    aria-label={t('admin-entities.columns.verified')}
                    className="scale-75"
                />
            </div>
        </PermissionGate>
    );
}
