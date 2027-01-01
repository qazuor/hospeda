import type { TranslationKey } from '@repo/i18n';
import {
    type AdminReferral,
    PermissionEnum,
    REFERRAL_STATUS_VALUES,
    type ReferralStatus
} from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { useEffect, useRef, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { NamedEntitySelectField } from '@/components/entity-form/fields/entity-selects/NamedEntitySelectField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import { useReferrals } from '../hooks/useReferrals';
import { ReferralProgramCard } from './ReferralProgramCard';
import {
    ReferralStuckRewardDialog,
    type ReferralStuckRewardTarget
} from './ReferralStuckRewardDialog';
import { ReferralVoidDialog, type ReferralVoidTarget } from './ReferralVoidDialog';

const PAGE_SIZE = 20;
interface ReferrerFilterProps {
    readonly referrerUserId?: string;
    readonly onReferrerChange: (id: string | undefined) => void;
}
/** Statuses an admin can still void a referral from. */
const VOIDABLE: readonly ReferralStatus[] = ['SIGNED_UP', 'QUALIFYING', 'QUALIFIED'];

/**
 * Referral admin: program values, filtered list, void actions (HOS-3059) and the
 * two actions on a stuck reward, mark applied and retry (HOS-3105).
 */
export function ReferralsScreen(filter: ReferrerFilterProps) {
    // Announces hydration with `data-hydrated`, same pattern as PromoCodesScreen (HOS-1889).
    const screenRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        screenRef.current?.setAttribute('data-hydrated', 'true');
    }, []);

    return (
        <div
            ref={screenRef}
            data-testid="referrals-hydration"
            className="space-y-4"
        >
            <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_REFERRALS]}>
                <ReferralProgramCard />
                <ReferralsBody {...filter} />
            </PermissionGate>
        </div>
    );
}

function formatDate(value: string, locale: string): string {
    return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeZone: MARKET_TIMEZONE
    }).format(new Date(value));
}

function ReferralsBody({ referrerUserId, onReferrerChange }: ReferrerFilterProps) {
    const { t, tPlural, locale } = useTranslations();
    const key = (value: string) => t(value as TranslationKey);
    const [page, setPage] = useState(1);
    const [status, setStatus] = useState<ReferralStatus | ''>('');
    const [voiding, setVoiding] = useState<ReferralVoidTarget | null>(null);
    const [resolving, setResolving] = useState<ReferralStuckRewardTarget | null>(null);
    const query = useReferrals({
        page,
        pageSize: PAGE_SIZE,
        status: status || undefined,
        referrerUserId
    });

    return (
        <Card data-testid="referrals-screen">
            <CardContent className="space-y-4 pt-6">
                <h2 className="font-semibold text-lg">{key('admin-billing.referrals.title')}</h2>
                <div className="flex flex-wrap items-end gap-4">
                    <div className="space-y-1">
                        <Label htmlFor="referral-filter-status">
                            {key('admin-billing.referrals.filters.status')}
                        </Label>
                        <select
                            id="referral-filter-status"
                            data-testid="referral-filter-status"
                            className="flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                            value={status}
                            onChange={(event) => {
                                setStatus(event.target.value as ReferralStatus | '');
                                setPage(1);
                            }}
                        >
                            <option value="">
                                {key('admin-billing.referrals.filters.allStatuses')}
                            </option>
                            {REFERRAL_STATUS_VALUES.map((value) => (
                                <option
                                    key={value}
                                    value={value}
                                >
                                    {key(`admin-billing.referrals.status.${value}`)}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="space-y-1">
                        <NamedEntitySelectField
                            kind="user"
                            config={{
                                id: 'referral-filter-referrer',
                                type: FieldTypeEnum.USER_SELECT,
                                label: key('admin-billing.referrals.filters.referrer')
                            }}
                            value={referrerUserId}
                            onChange={(id) => {
                                onReferrerChange(id);
                                setPage(1);
                            }}
                        />
                    </div>
                </div>
                {query.isLoading ? <p>{key('admin-billing.referrals.loading')}</p> : null}
                {query.isError ? (
                    <div
                        role="alert"
                        className="space-y-2"
                    >
                        <p>{key('admin-billing.referrals.loadError')}</p>
                        <Button
                            variant="outline"
                            onClick={() => void query.refetch()}
                        >
                            {key('admin-billing.referrals.retry')}
                        </Button>
                    </div>
                ) : null}
                {query.data && query.data.items.length === 0 ? (
                    <p>{key('admin-billing.referrals.empty')}</p>
                ) : null}
                {query.data && query.data.items.length > 0 ? (
                    <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-sm">
                            <thead>
                                <tr className="border-b">
                                    {[
                                        'referrer',
                                        'referee',
                                        'code',
                                        'status',
                                        'reward',
                                        'createdAt',
                                        'actions'
                                    ].map((column) => (
                                        <th
                                            className="p-2"
                                            key={column}
                                            scope="col"
                                        >
                                            {key(`admin-billing.referrals.columns.${column}`)}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {query.data.items.map((referral) => (
                                    <ReferralRow
                                        key={referral.id}
                                        referral={referral}
                                        locale={locale}
                                        t={key}
                                        tPlural={tPlural as (k: string, c: number) => string}
                                        onVoidReferral={() =>
                                            setVoiding({
                                                kind: 'referral',
                                                id: referral.id,
                                                referrerEmail: referral.referrerEmail,
                                                refereeEmail: referral.refereeEmail
                                            })
                                        }
                                        onVoidReward={() =>
                                            referral.reward &&
                                            setVoiding({
                                                kind: 'reward',
                                                id: referral.reward.id,
                                                referrerEmail: referral.referrerEmail,
                                                refereeEmail: referral.refereeEmail
                                            })
                                        }
                                        onResolveStuck={(operation) =>
                                            referral.reward &&
                                            setResolving({
                                                rewardId: referral.reward.id,
                                                referrerEmail: referral.referrerEmail,
                                                refereeEmail: referral.refereeEmail,
                                                operation
                                            })
                                        }
                                    />
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : null}
                {query.data ? (
                    <nav
                        aria-label={key('admin-billing.referrals.pagination')}
                        className="flex items-center justify-between"
                    >
                        <span>
                            {key('admin-billing.referrals.total')}: {query.data.pagination.total}
                        </span>
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                disabled={page <= 1}
                                onClick={() => setPage((current) => current - 1)}
                            >
                                {key('admin-billing.referrals.previous')}
                            </Button>
                            <Button
                                variant="outline"
                                disabled={page >= query.data.pagination.totalPages}
                                onClick={() => setPage((current) => current + 1)}
                            >
                                {key('admin-billing.referrals.next')}
                            </Button>
                        </div>
                    </nav>
                ) : null}
                <ReferralVoidDialog
                    target={voiding}
                    onOpenChange={(open) => {
                        if (!open) setVoiding(null);
                    }}
                />
                <ReferralStuckRewardDialog
                    target={resolving}
                    onOpenChange={(open) => {
                        if (!open) setResolving(null);
                    }}
                />
            </CardContent>
        </Card>
    );
}

function ReferralRow({
    referral,
    locale,
    t,
    tPlural,
    onVoidReferral,
    onVoidReward,
    onResolveStuck
}: {
    readonly referral: AdminReferral;
    readonly locale: string;
    readonly t: (key: string) => string;
    readonly tPlural: (key: string, count: number) => string;
    readonly onVoidReferral: () => void;
    readonly onVoidReward: () => void;
    readonly onResolveStuck: (operation: ReferralStuckRewardTarget['operation']) => void;
}) {
    const reward = referral.reward;
    const canVoidReferral = VOIDABLE.includes(referral.status);
    const canVoidReward = reward?.status === 'PENDING_APPLICATION';
    const canResolveStuck = canVoidReward && reward?.needsReview === true;
    return (
        <tr
            data-testid="referral-row"
            data-referral-id={referral.id}
            className="border-b align-top"
        >
            <td className="p-2">
                {referral.referrerEmail ?? t('admin-billing.referrals.personUnavailable')}
            </td>
            <td className="p-2">
                {referral.refereeEmail ?? t('admin-billing.referrals.personUnavailable')}
            </td>
            <td className="p-2 font-medium">{referral.code}</td>
            <td className="p-2">
                {t(`admin-billing.referrals.status.${referral.status}`)}
                {referral.voidedReason ? (
                    <span className="block text-muted-foreground text-xs">
                        {t(`admin-billing.referrals.voidReason.${referral.voidedReason}`)}
                    </span>
                ) : null}
            </td>
            <td className="p-2">
                {reward ? (
                    <>
                        {t(`admin-billing.referrals.rewardKind.${reward.kind}`)},{' '}
                        {tPlural('admin-billing.referrals.months', reward.months)}
                        <span className="block text-muted-foreground text-xs">
                            {t(`admin-billing.referrals.rewardStatus.${reward.status}`)}
                        </span>
                        {reward.needsReview ? (
                            <Badge
                                data-testid="referral-needs-review"
                                variant="destructive"
                                title={t('admin-billing.referrals.needsReview.hint')}
                            >
                                {t('admin-billing.referrals.needsReview.label')}
                            </Badge>
                        ) : null}
                    </>
                ) : (
                    t('admin-billing.referrals.noReward')
                )}
            </td>
            <td className="p-2">{formatDate(referral.createdAt, locale)}</td>
            <td className="space-x-2 p-2">
                {canVoidReferral ? (
                    <Button
                        data-testid="referral-void"
                        variant="outline"
                        onClick={onVoidReferral}
                    >
                        {t('admin-billing.referrals.voidReferral.button')}
                    </Button>
                ) : null}
                {canResolveStuck ? (
                    <>
                        <Button
                            data-testid="referral-reward-mark-applied"
                            variant="outline"
                            onClick={() => onResolveStuck('mark-applied')}
                        >
                            {t('admin-billing.referrals.markApplied.button')}
                        </Button>
                        <Button
                            data-testid="referral-reward-retry"
                            variant="outline"
                            onClick={() => onResolveStuck('retry')}
                        >
                            {t('admin-billing.referrals.retryReward.button')}
                        </Button>
                    </>
                ) : null}
                {canVoidReward ? (
                    <Button
                        data-testid="referral-reward-void"
                        variant="outline"
                        onClick={onVoidReward}
                    >
                        {t('admin-billing.referrals.voidReward.button')}
                    </Button>
                ) : null}
            </td>
        </tr>
    );
}
