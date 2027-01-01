import {
    type PermanentGrantAnchorBody,
    PermanentGrantAnchorBodySchema,
    type PermanentGrantAnchorResponse,
    type PermanentGrantCreateRequest,
    PermanentGrantCreateRequestSchema,
    type PermanentGrantCreateResponse,
    type PermanentGrantRevocationResponse
} from '@repo/schemas';
import { useState } from 'react';
import { z } from 'zod';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { OwnerSelect } from '@/components/selects/OwnerSelect';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import {
    useLivePermanentGrant,
    usePermanentGrant,
    usePermanentGrantAnchor,
    usePermanentGrantAnchorPreview,
    usePermanentGrantPreview,
    usePermanentGrantRevocationPreview
} from '../hooks/usePermanentGrants';
import { AnchorForm } from './AnchorForm';
import { GrantForm } from './GrantForm';
import { GrantRefusal } from './GrantRefusal';
import { PermanentGrantConfirmation } from './PermanentGrantConfirmation';
import {
    PermanentGrantRevocationConfirmation,
    PermanentGrantRevocationResult
} from './PermanentGrantRevocationConfirmation';
import { PermanentGrantSubject, type PermanentGrantSubjectValue } from './PermanentGrantSubject';

type Action = 'grant' | 'anchor' | 'revoke' | null;
/** An act that was done, with the person and plans its confirmation named. */
type Result = { readonly subject: PermanentGrantSubjectValue } & (
    | { kind: 'grant'; value: PermanentGrantCreateResponse }
    | { kind: 'anchor'; value: PermanentGrantAnchorResponse }
    | { kind: 'revoke'; value: PermanentGrantRevocationResponse }
);

/**
 * Looks up a person by name or email and grants, anchors or revokes their permanent access.
 *
 * @param props.initialUserId - The person chosen, from the address of the page.
 * @param props.onSearch - Another person was chosen, or none (`undefined`).
 */
export function PermanentGrantsScreen({
    initialUserId,
    onSearch
}: {
    initialUserId?: string;
    onSearch: (userId: string | undefined) => void;
}) {
    const { t } = useTranslations();
    const [action, setAction] = useState<Action>(null);
    const [grantBody, setGrantBody] = useState<PermanentGrantCreateRequest | null>(null);
    const [anchorBody, setAnchorBody] = useState<PermanentGrantAnchorBody | null>(null);
    const [result, setResult] = useState<Result | null>(null);
    const [actError, setActError] = useState<unknown>(null);
    const userId = initialUserId ?? '';
    const validId = z.uuid().safeParse(userId).success;
    const live = useLivePermanentGrant({ userId, enabled: validId });
    const grantPreview = usePermanentGrantPreview({ body: grantBody, enabled: action === 'grant' });
    const anchorPreview = usePermanentGrantAnchorPreview({
        permanentGrantId: live.data?.grant?.permanentGrantId ?? '',
        body: anchorBody,
        enabled: action === 'anchor'
    });
    const revocationPreview = usePermanentGrantRevocationPreview({
        permanentGrantId: live.data?.grant?.permanentGrantId ?? '',
        enabled: action === 'revoke'
    });
    const grant = usePermanentGrant();
    const anchor = usePermanentGrantAnchor();
    const clear = () => {
        setAction(null);
        setGrantBody(null);
        setAnchorBody(null);
        setActError(null);
    };
    const select = (next: Action) => {
        clear();
        setResult(null);
        setAction(next);
    };
    const choose = (next: string) => {
        clear();
        setResult(null);
        onSearch(next || undefined);
    };
    const submit = async () => {
        setActError(null);
        try {
            if (action === 'grant' && grantBody && grantPreview.data) {
                const body = PermanentGrantCreateRequestSchema.parse(grantBody);
                const value = await grant.mutateAsync(body);
                setResult({ kind: 'grant', value, subject: grantPreview.data });
                clear();
            } else if (
                action === 'anchor' &&
                anchorBody &&
                anchorPreview.data &&
                live.data?.grant
            ) {
                const body = PermanentGrantAnchorBodySchema.parse(anchorBody);
                const value = await anchor.mutateAsync({
                    permanentGrantId: live.data.grant.permanentGrantId,
                    userId,
                    body
                });
                setResult({ kind: 'anchor', value, subject: anchorPreview.data });
                clear();
            }
        } catch (error) {
            setActError(error);
        }
    };
    const revocation = revocationPreview.data;
    const currentPreview = action === 'grant' ? grantPreview : anchorPreview;
    return (
        <Card data-testid="permanent-grants-screen">
            <CardContent className="space-y-5 pt-6">
                <OwnerSelect
                    value={userId || undefined}
                    onValueChange={choose}
                    disabled={grant.isPending || anchor.isPending}
                    searchField={{
                        id: 'permanent-grant-beneficiary',
                        type: FieldTypeEnum.USER_SELECT,
                        label: t('admin-billing.permanentGrants.beneficiary'),
                        placeholder: t('admin-billing.permanentGrants.beneficiaryPlaceholder'),
                        required: true,
                        modes: ['create']
                    }}
                />
                {validId && live.isLoading ? (
                    <p>{t('admin-billing.permanentGrants.loading')}</p>
                ) : null}
                {live.error ? (
                    <GrantRefusal
                        error={live.error}
                        onRetry={() => void live.refetch()}
                    />
                ) : null}
                {live.data && !live.error ? (
                    <section
                        data-testid="permanent-grant-live"
                        className="space-y-3"
                    >
                        <EntityRef
                            entity={live.data.beneficiary}
                            variant="detail"
                        />
                        {live.data.grant ? (
                            <>
                                <h2 className="font-semibold">
                                    {t('admin-billing.permanentGrants.liveGrant')}
                                </h2>
                                <ul>
                                    {live.data.grant.anchors.map((row) => (
                                        <li key={row.vertical}>
                                            <EntityRef entity={row.plan} />
                                        </li>
                                    ))}
                                </ul>
                                <div className="flex gap-2">
                                    <Button
                                        type="button"
                                        onClick={() => select('anchor')}
                                        data-testid="permanent-grant-anchor-action"
                                    >
                                        {t('admin-billing.permanentGrants.anchor')}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="destructive"
                                        onClick={() => select('revoke')}
                                        data-testid="permanent-grant-revoke-action"
                                    >
                                        {t('admin-billing.permanentGrants.revoke')}
                                    </Button>
                                </div>
                            </>
                        ) : (
                            <>
                                <p>{t('admin-billing.permanentGrants.noGrant')}</p>
                                {live.data.beneficiary.status === 'missing' ? null : (
                                    <Button
                                        type="button"
                                        onClick={() => select('grant')}
                                        data-testid="permanent-grant-grant-action"
                                    >
                                        {t('admin-billing.permanentGrants.grant')}
                                    </Button>
                                )}
                            </>
                        )}
                    </section>
                ) : null}
                {action === 'grant' && !grantBody ? (
                    <GrantForm
                        userId={userId}
                        mode="grant"
                        onPreview={(body) => setGrantBody(body as PermanentGrantCreateRequest)}
                    />
                ) : null}
                {action === 'anchor' && !anchorBody ? (
                    <AnchorForm
                        userId={userId}
                        onPreview={setAnchorBody}
                    />
                ) : null}
                {(action === 'grant' || action === 'anchor') && (grantBody || anchorBody) ? (
                    <>
                        {currentPreview.isLoading || currentPreview.isFetching ? (
                            <p data-testid="permanent-grant-preview-loading">
                                {t('admin-billing.permanentGrants.loading')}
                            </p>
                        ) : null}
                        {currentPreview.error ? (
                            <GrantRefusal
                                error={currentPreview.error}
                                onRetry={() => void currentPreview.refetch()}
                            />
                        ) : null}
                        {currentPreview.data && !currentPreview.isFetching ? (
                            <PermanentGrantConfirmation
                                preview={currentPreview.data}
                                action={action}
                                pending={grant.isPending || anchor.isPending}
                                onConfirm={submit}
                                onBack={clear}
                            />
                        ) : null}
                    </>
                ) : null}
                {action === 'revoke' ? (
                    <>
                        {revocationPreview.isLoading || revocationPreview.isFetching ? (
                            <p>{t('admin-billing.permanentGrants.loading')}</p>
                        ) : null}
                        {revocationPreview.error ? (
                            <GrantRefusal
                                error={revocationPreview.error}
                                onRetry={() => void revocationPreview.refetch()}
                            />
                        ) : null}
                        {revocation && !revocationPreview.isFetching ? (
                            <PermanentGrantRevocationConfirmation
                                preview={revocation}
                                userId={userId}
                                onBack={clear}
                                onCompleted={(value) => {
                                    setResult({ kind: 'revoke', value, subject: revocation });
                                    clear();
                                }}
                            />
                        ) : null}
                    </>
                ) : null}
                {actError ? <GrantRefusal error={actError} /> : null}
                {result?.kind === 'revoke' ? (
                    <PermanentGrantRevocationResult
                        result={result.value}
                        subject={result.subject}
                    />
                ) : null}
                {result?.kind === 'grant' || result?.kind === 'anchor' ? (
                    <div data-testid="permanent-grant-result">
                        <p>
                            {t(
                                result.kind === 'grant'
                                    ? 'admin-billing.permanentGrants.resultGrant'
                                    : 'admin-billing.permanentGrants.resultAnchor'
                            )}
                        </p>
                        <PermanentGrantSubject {...result.subject} />
                    </div>
                ) : null}
            </CardContent>
        </Card>
    );
}
