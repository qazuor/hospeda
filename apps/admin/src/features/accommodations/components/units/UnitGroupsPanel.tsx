import {
    type AccommodationFamily,
    isUnlimitedLimit,
    type OwnerListedUnitGroup,
    type OwnerUnit,
    type OwnerUnitGroup,
    type OwnerUnitUsage,
    PermissionEnum,
    PriceCurrencyEnum,
    PublicationStatusEnum,
    parseFormNumber,
    resolveUnitNoun,
    UnitCountSchema,
    UnitNameSchema,
    type UnitVisibilityHttpBody
} from '@repo/schemas';
import { useId, useState } from 'react';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { canEditListing } from '@/features/listing/config/listing-moderation-actions';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useHasAllPermissions } from '@/hooks/use-user-permissions';
import {
    UNIT_REASON_MAX_LENGTH,
    useAccommodationUnits,
    useUnitVisibility,
    useUpdateUnit
} from '../../hooks/useAccommodationUnits';
import { useAddUnits } from '../../hooks/useUnitAdditions';
import { describeFormIssues, describeUnitError, UNIT_FORM_LOCALE } from '../../utils/unit-errors';
import { UnitDeleteDialog } from './UnitDeleteDialog';
import { UnitGroupCard } from './UnitGroupCard';
import { UnitGroupFormDialog } from './UnitGroupFormDialog';
import { UnitPromptDialog } from './UnitPromptDialog';

const ROOT = 'admin-pages.accommodations.units';

/** Props of {@link UnitGroupsPanel}. */
export interface UnitGroupsPanelProps {
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    readonly publicationStatus: PublicationStatusEnum | null | undefined;
    /** The currency of the listing, for its first group. */
    readonly currency: OwnerUnitGroup['currency'] | null | undefined;
}

/** The dialog that is open. */
type OpenDialog =
    | { readonly kind: 'group'; readonly group: OwnerListedUnitGroup | null }
    | { readonly kind: 'add'; readonly group: OwnerListedUnitGroup }
    | { readonly kind: 'rename'; readonly unit: OwnerUnit }
    | {
          readonly kind: 'delete';
          readonly target: {
              readonly kind: 'unit' | 'group';
              readonly id: string;
              readonly name: string;
          };
      };

/** How much of the plan the owner uses. "No maximum" is never told as a number. */
function PlanUsage({ usage }: { readonly usage: OwnerUnitUsage }) {
    const { t } = useTranslations();
    const { published, max } = usage;
    const text =
        max === null || isUnlimitedLimit({ value: max })
            ? t(`${ROOT}.usage.open`, { published })
            : max === 0
              ? t(`${ROOT}.usage.none`, { published })
              : t(`${ROOT}.usage.capped`, { published, max });
    return (
        <div className="rounded-lg border bg-card p-4">
            <p className="text-muted-foreground text-sm">{t(`${ROOT}.usage.title`)}</p>
            <p className="font-semibold">{text}</p>
            <p className="text-muted-foreground text-xs">{t(`${ROOT}.usage.scope`)}</p>
        </div>
    );
}

/**
 * The groups and units of a complex or hotel, for the team (HOS-55): their state, and the changes
 * the owner could make. Every change is made on somebody else's listing, so it needs the permission
 * for that and is registered with the reason that was written.
 */
export function UnitGroupsPanel({
    accommodationId,
    family,
    publicationStatus,
    currency
}: UnitGroupsPanelProps) {
    const { t, tPlural } = useTranslations();
    const { addToast } = useToast();
    const reasonId = useId();
    const [reason, setReason] = useState('');
    const [dialog, setDialog] = useState<OpenDialog | null>(null);
    const hasPermission = useHasAllPermissions([
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
    ]);
    const units = useAccommodationUnits({ accommodationId, enabled: family !== 'SINGLE' });
    const showUnits = useUnitVisibility({ accommodationId, reason });
    const updateUnit = useUpdateUnit({ accommodationId, reason });
    const addUnits = useAddUnits({ accommodationId, reason });

    if (family === 'SINGLE') {
        return <p className="text-muted-foreground">{t(`${ROOT}.notMultiple`)}</p>;
    }
    if (units.isLoading) return <div className="h-32 animate-pulse rounded-md bg-muted" />;
    if (!units.data) {
        return (
            <QueryErrorState
                error={units.error}
                onRetry={() => void units.refetch()}
                title={t(`${ROOT}.loadError`)}
            />
        );
    }

    const { groups, usage } = units.data;
    const unitNoun = resolveUnitNoun({ family, unitNoun: units.data.unitNoun });
    const canEdit = hasPermission && canEditListing({ publicationStatus });
    const isListingPublished = publicationStatus === PublicationStatusEnum.PUBLISHED;
    // Over a list that is not the last one, a new attempt could repeat what was already made.
    const isOutdated = units.isRefetchError;
    const isBusy =
        isOutdated ||
        units.isFetching ||
        showUnits.isPending ||
        updateUnit.isPending ||
        addUnits.isPending;
    const countUnits = (count: number): string =>
        `${count} ${t(`accommodation-units.unit_noun.${unitNoun}.${count === 1 ? 'singular' : 'plural'}`)}`;

    const closeDialog = (open: boolean): void => {
        if (!open) setDialog(null);
    };
    const tellDone = (
        key:
            | 'saved'
            | 'created'
            | 'added'
            | 'published'
            | 'hidden'
            | 'repairStarted'
            | 'repairEnded'
            | 'deleted'
    ): void => addToast({ message: t(`${ROOT}.done.${key}`), variant: 'success' });

    async function changeVisibility(body: UnitVisibilityHttpBody): Promise<void> {
        try {
            await showUnits.mutateAsync(body);
            tellDone(body.publish.length > 0 ? 'published' : 'hidden');
        } catch (error) {
            addToast({ message: describeUnitError({ error, t }).message, variant: 'error' });
        }
    }

    async function setRepair({ id, outOfService }: OwnerUnit): Promise<void> {
        try {
            await updateUnit.mutateAsync({
                unitId: id,
                changes: { outOfService: !outOfService }
            });
            tellDone(outOfService ? 'repairEnded' : 'repairStarted');
        } catch (error) {
            addToast({ message: describeUnitError({ error, t }).message, variant: 'error' });
        }
    }

    const readCount = (text: string) =>
        UnitCountSchema.safeParse(
            parseFormNumber({ text, locale: UNIT_FORM_LOCALE }) ?? Number.NaN
        );
    /** The first thing wrong with a value, or `null`. */
    const firstProblem = (
        result: ReturnType<typeof UnitNameSchema.safeParse> | ReturnType<typeof readCount>
    ) =>
        result.success
            ? null
            : (Object.values(describeFormIssues({ issues: result.error.issues, t }))[0] ?? null);

    async function rename(unit: OwnerUnit, text: string): Promise<void> {
        const name = UnitNameSchema.parse(text);
        if (name === unit.name) return;
        await updateUnit.mutateAsync({ unitId: unit.id, changes: { name } });
        tellDone('saved');
    }

    async function addToGroup(group: OwnerListedUnitGroup, text: string): Promise<void> {
        const { data: count } = readCount(text);
        if (count === undefined) return;
        await addUnits.mutateAsync({
            groupId: group.id,
            count,
            knownUnitIds: group.units.map(({ id }) => id)
        });
        tellDone('added');
    }

    /** Opens the form again over what the API has now. */
    async function reloadGroup(groupId: string): Promise<void> {
        const { data, error } = await units.refetch();
        if (error || !data) {
            addToast({ message: t(`${ROOT}.loadError`), variant: 'error' });
            return;
        }
        const group = data.groups.find(({ id }) => id === groupId);
        setDialog(group ? { kind: 'group', group } : null);
        if (!group) addToast({ message: t(`${ROOT}.errors.gone`), variant: 'error' });
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="font-semibold text-lg">{t(`${ROOT}.title`)}</h2>
                    <p className="text-muted-foreground text-sm">
                        {t(`${ROOT}.summary`, {
                            groups: tPlural(`${ROOT}.groupCount`, groups.length),
                            units: countUnits(
                                groups.reduce((total, group) => total + group.units.length, 0)
                            )
                        })}
                    </p>
                </div>
                {canEdit ? (
                    <Button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setDialog({ kind: 'group', group: null })}
                    >
                        {t(`${ROOT}.actions.addGroup`)}
                    </Button>
                ) : null}
            </div>

            {isOutdated ? (
                <QueryErrorState
                    error={units.error}
                    onRetry={() => void units.refetch()}
                    title={t(`${ROOT}.refreshError`)}
                />
            ) : null}
            <PlanUsage usage={usage} />

            {canEdit ? (
                <div className="space-y-1">
                    <Label htmlFor={reasonId}>{t(`${ROOT}.reason.label`)}</Label>
                    <Input
                        id={reasonId}
                        value={reason}
                        maxLength={UNIT_REASON_MAX_LENGTH}
                        aria-describedby={`${reasonId}-help`}
                        onChange={({ target }) => setReason(target.value)}
                    />
                    <p
                        id={`${reasonId}-help`}
                        className="text-muted-foreground text-xs"
                    >
                        {t(`${ROOT}.reason.help`)}
                    </p>
                    <p className="text-muted-foreground text-xs">{t(`${ROOT}.photosHint`)}</p>
                </div>
            ) : (
                <p className="text-muted-foreground text-sm">
                    {t(`${ROOT}.${hasPermission ? 'stateBlocksEdit' : 'readOnly'}`)}
                </p>
            )}
            {canEdit && !isListingPublished ? (
                <p className="text-sm">{t(`${ROOT}.listingNotPublished`)}</p>
            ) : null}

            {groups.length === 0 ? (
                <p className="text-muted-foreground">{t(`${ROOT}.empty`)}</p>
            ) : (
                groups.map((group) => (
                    <UnitGroupCard
                        key={group.id}
                        group={group}
                        countLabel={countUnits(group.units.length)}
                        isListingPublished={isListingPublished}
                        isBusy={isBusy}
                        actions={
                            canEdit
                                ? {
                                      editGroup: () => setDialog({ kind: 'group', group }),
                                      addUnits: () => setDialog({ kind: 'add', group }),
                                      deleteGroup: () =>
                                          setDialog({
                                              kind: 'delete',
                                              target: {
                                                  kind: 'group',
                                                  id: group.id,
                                                  name: group.name
                                              }
                                          }),
                                      publish: (ids) =>
                                          void changeVisibility({ publish: [...ids], hide: [] }),
                                      hide: ({ id }) =>
                                          void changeVisibility({ publish: [], hide: [id] }),
                                      setRepair: (unit) => void setRepair(unit),
                                      rename: (unit) => setDialog({ kind: 'rename', unit }),
                                      deleteUnit: ({ id, name }) =>
                                          setDialog({
                                              kind: 'delete',
                                              target: { kind: 'unit', id, name }
                                          })
                                  }
                                : null
                        }
                    />
                ))
            )}

            {dialog?.kind === 'group' ? (
                <UnitGroupFormDialog
                    key={dialog.group ? `${dialog.group.id}-${dialog.group.version}` : 'new'}
                    accommodationId={accommodationId}
                    family={family}
                    unitNoun={unitNoun}
                    currency={groups[0]?.currency ?? currency ?? PriceCurrencyEnum.ARS}
                    reason={reason}
                    group={dialog.group}
                    groupIds={groups.map(({ id }) => id)}
                    onOpenChange={closeDialog}
                    onSaved={() => tellDone(dialog.group ? 'saved' : 'created')}
                    onReload={() => dialog.group && void reloadGroup(dialog.group.id)}
                />
            ) : null}
            {dialog?.kind === 'add' ? (
                <UnitPromptDialog
                    title={t(`${ROOT}.add.title`, { name: dialog.group.name })}
                    description={t(`${ROOT}.add.description`)}
                    label={t(`${ROOT}.add.label`)}
                    initialValue="1"
                    inputMode="numeric"
                    onOpenChange={closeDialog}
                    validate={(text) => firstProblem(readCount(text))}
                    onSave={(text) => addToGroup(dialog.group, text)}
                />
            ) : null}
            {dialog?.kind === 'rename' ? (
                <UnitPromptDialog
                    title={t(`${ROOT}.rename.title`, { name: dialog.unit.name })}
                    description={t(`${ROOT}.rename.description`)}
                    label={t(`${ROOT}.rename.label`)}
                    initialValue={dialog.unit.name}
                    onOpenChange={closeDialog}
                    validate={(text) => firstProblem(UnitNameSchema.safeParse(text))}
                    onSave={(text) => rename(dialog.unit, text)}
                />
            ) : null}
            {dialog?.kind === 'delete' ? (
                <UnitDeleteDialog
                    accommodationId={accommodationId}
                    reason={reason}
                    target={dialog.target}
                    onOpenChange={closeDialog}
                    onDeleted={() => tellDone('deleted')}
                />
            ) : null}
        </div>
    );
}
