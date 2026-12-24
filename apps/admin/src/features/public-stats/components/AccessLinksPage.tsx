import en from '@repo/i18n/locales/en/admin-pages.json';
import es from '@repo/i18n/locales/es/admin-pages.json';
import pt from '@repo/i18n/locales/pt/admin-pages.json';
import {
    PermissionEnum,
    PUBLIC_STATS_ACCESS_EXPIRY_DAYS,
    type PublicStatsAccessLink,
    PublicStatsAccessLinkCreateSchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { env } from '@/env';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { ACCESS_LINK_LOCALES, type AccessLinkLocale, buildAccessLinkUrl } from '../access-link-url';
import { useAccessLinks, useCreateAccessLink, useRevokeAccessLink } from '../use-access-links';

const COPY_BY_LOCALE = { es, en, pt } as const;
type Copy = (typeof COPY_BY_LOCALE)['es']['publicStats']['links'];

const SELECT_CLASS =
    'border-input bg-background h-9 w-full rounded-md border px-3 text-sm shadow-xs';

function formatDate({ value, locale }: { readonly value: string | null; readonly locale: string }) {
    if (value === null) return null;
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(value)
    );
}

/**
 * Picks the singular or plural expiry label for a day count.
 *
 * @param input.copy - The links screen copy
 * @param input.count - Days until the link expires
 * @returns The label with the count filled in
 */
const expiryLabel = (input: { readonly copy: Copy; readonly count: number }): string =>
    (input.count === 1 ? input.copy.expiryOption_one : input.copy.expiryOption_other).replace(
        '{{count}}',
        String(input.count)
    );

/**
 * Personal access links of the public stats page (HOS-3217 F2 §6.12): issue a
 * link per prospective client, see its state and openings, revoke it. The full
 * link is shown once, right after creation. Renders nothing without
 * `ANALYTICS_TRACKING_MODE_MANAGE`.
 */
export function AccessLinksPage() {
    const permissions = useUserPermissions();
    if (!permissions.includes(PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE)) return null;
    return <AccessLinksBody />;
}

function AccessLinksBody() {
    const { locale } = useTranslations();
    const selectedLocale = locale === 'en' || locale === 'pt' ? locale : 'es';
    const copy: Copy = COPY_BY_LOCALE[selectedLocale].publicStats.links;
    const links = useAccessLinks();
    const revoke = useRevokeAccessLink();
    const [createOpen, setCreateOpen] = useState(false);
    const [toRevoke, setToRevoke] = useState<PublicStatsAccessLink | null>(null);
    const [revokeFailed, setRevokeFailed] = useState(false);

    const confirmRevoke = async () => {
        if (!toRevoke) return;
        setRevokeFailed(false);
        try {
            await revoke.mutateAsync({ id: toRevoke.id });
            setToRevoke(null);
        } catch {
            setRevokeFailed(true);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h2 className="font-semibold text-lg">{copy.title}</h2>
                    <p className="text-muted-foreground text-sm">{copy.description}</p>
                    <Link
                        to="/platform/public-stats"
                        className="text-primary text-sm underline"
                    >
                        {copy.back}
                    </Link>
                </div>
                <Button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    data-testid="new-link"
                >
                    {copy.newButton}
                </Button>
            </div>

            {links.isLoading && <p data-testid="links-loading">{copy.loading}</p>}
            {links.isError && (
                <div
                    className="flex items-center gap-3"
                    role="alert"
                >
                    <p className="text-destructive text-sm">{copy.error}</p>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void links.refetch()}
                    >
                        {copy.retry}
                    </Button>
                </div>
            )}
            {links.data && links.data.length === 0 && (
                <p
                    className="text-muted-foreground text-sm"
                    data-testid="links-empty"
                >
                    {copy.empty}
                </p>
            )}
            {links.data && links.data.length > 0 && (
                <LinksTable
                    links={links.data}
                    copy={copy}
                    locale={selectedLocale}
                    onRevoke={(link) => {
                        setRevokeFailed(false);
                        setToRevoke(link);
                    }}
                />
            )}

            <CreateLinkDialog
                open={createOpen}
                onClose={() => setCreateOpen(false)}
                copy={copy}
                locale={selectedLocale}
            />

            <AlertDialog
                open={toRevoke !== null}
                onOpenChange={(open) => {
                    if (!open) setToRevoke(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{copy.revokeTitle}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {copy.revokeBody.replace('{{label}}', toRevoke?.label ?? '')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {revokeFailed && (
                        <p
                            className="text-destructive text-sm"
                            role="alert"
                        >
                            {copy.revokeError}
                        </p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={(event) => {
                                event.preventDefault();
                                void confirmRevoke();
                            }}
                        >
                            {copy.revokeConfirm}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}

function LinksTable({
    links,
    copy,
    locale,
    onRevoke
}: {
    readonly links: readonly PublicStatsAccessLink[];
    readonly copy: Copy;
    readonly locale: string;
    readonly onRevoke: (link: PublicStatsAccessLink) => void;
}) {
    const statusLabel = {
        active: copy.statusActive,
        expired: copy.statusExpired,
        revoked: copy.statusRevoked
    } as const;
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
                <thead>
                    <tr className="border-b">
                        <th className="p-2">{copy.colLabel}</th>
                        <th className="p-2">{copy.colHint}</th>
                        <th className="p-2">{copy.colCreator}</th>
                        <th className="p-2">{copy.colStatus}</th>
                        <th className="p-2">{copy.colExpires}</th>
                        <th className="p-2">{copy.colFirstOpen}</th>
                        <th className="p-2">{copy.colLastOpen}</th>
                        <th className="p-2">{copy.colOpens}</th>
                        <th className="p-2">{copy.colActions}</th>
                    </tr>
                </thead>
                <tbody>
                    {links.map((link) => (
                        <tr
                            key={link.id}
                            className="border-b"
                            data-testid={`link-${link.id}`}
                        >
                            <td className="p-2">{link.label}</td>
                            <td className="p-2 font-mono">…{link.tokenHint}</td>
                            <td className="p-2">{link.createdByName ?? '—'}</td>
                            <td
                                className="p-2"
                                data-testid={`status-${link.id}`}
                            >
                                {statusLabel[link.status]}
                            </td>
                            <td className="p-2">{formatDate({ value: link.expiresAt, locale })}</td>
                            <td className="p-2">
                                {formatDate({ value: link.firstOpenedAt, locale }) ?? copy.never}
                            </td>
                            <td className="p-2">
                                {formatDate({ value: link.lastOpenedAt, locale }) ?? copy.never}
                            </td>
                            <td className="p-2">{link.openCount}</td>
                            <td className="p-2">
                                {link.status === 'active' && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => onRevoke(link)}
                                    >
                                        {copy.revoke}
                                    </Button>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function CreateLinkDialog({
    open,
    onClose,
    copy,
    locale
}: {
    readonly open: boolean;
    readonly onClose: () => void;
    readonly copy: Copy;
    readonly locale: AccessLinkLocale;
}) {
    const create = useCreateAccessLink();
    const [pageLocale, setPageLocale] = useState<AccessLinkLocale>(locale);
    const [createdUrl, setCreatedUrl] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [failed, setFailed] = useState(false);
    const [labelError, setLabelError] = useState(false);
    const [siteUrlMissing, setSiteUrlMissing] = useState(false);

    const form = useForm({
        defaultValues: { label: '', expiresInDays: 30 as number },
        onSubmit: async ({ value }) => {
            const parsed = PublicStatsAccessLinkCreateSchema.safeParse(value);
            if (!parsed.success) {
                setLabelError(true);
                return;
            }
            setLabelError(false);
            setFailed(false);
            // Checked BEFORE creating: the token is shown once, so a link that cannot be
            // built (relative, unusable) must not burn it.
            const siteUrl = env.VITE_SITE_URL;
            if (!siteUrl) {
                setSiteUrlMissing(true);
                return;
            }
            setSiteUrlMissing(false);
            try {
                const created = await create.mutateAsync(parsed.data);
                setCreatedUrl(
                    buildAccessLinkUrl({
                        siteUrl,
                        locale: pageLocale,
                        token: created.token
                    })
                );
            } catch {
                setFailed(true);
            }
        }
    });

    const close = () => {
        // The link is dropped from memory with the dialog: it cannot be shown again.
        setCreatedUrl(null);
        setCopied(false);
        setFailed(false);
        setLabelError(false);
        setSiteUrlMissing(false);
        // Drops the mutation result: the raw token must not stay in the MutationCache.
        create.reset();
        form.reset();
        onClose();
    };

    const copyLink = async () => {
        if (createdUrl === null) return;
        await navigator.clipboard.writeText(createdUrl);
        setCopied(true);
    };

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) close();
            }}
        >
            <DialogContent>
                {createdUrl === null ? (
                    <form
                        onSubmit={(event) => {
                            event.preventDefault();
                            void form.handleSubmit();
                        }}
                        className="space-y-4"
                    >
                        <DialogHeader>
                            <DialogTitle>{copy.createTitle}</DialogTitle>
                            <DialogDescription>{copy.description}</DialogDescription>
                        </DialogHeader>
                        <form.Field name="label">
                            {(field) => (
                                <div className="space-y-1">
                                    <Label htmlFor="link-label">{copy.labelField}</Label>
                                    <Input
                                        id="link-label"
                                        value={field.state.value}
                                        placeholder={copy.labelPlaceholder}
                                        maxLength={120}
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    />
                                    {labelError && (
                                        <p
                                            className="text-destructive text-sm"
                                            role="alert"
                                        >
                                            {copy.labelRequired}
                                        </p>
                                    )}
                                </div>
                            )}
                        </form.Field>
                        <form.Field name="expiresInDays">
                            {(field) => (
                                <div className="space-y-1">
                                    <Label htmlFor="link-expiry">{copy.expiryField}</Label>
                                    <select
                                        id="link-expiry"
                                        className={SELECT_CLASS}
                                        value={field.state.value}
                                        onChange={(event) =>
                                            field.handleChange(Number(event.target.value))
                                        }
                                    >
                                        {PUBLIC_STATS_ACCESS_EXPIRY_DAYS.map((days) => (
                                            <option
                                                key={days}
                                                value={days}
                                            >
                                                {expiryLabel({ copy, count: days })}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                        </form.Field>
                        <div className="space-y-1">
                            <Label htmlFor="link-locale">{copy.languageField}</Label>
                            <select
                                id="link-locale"
                                className={SELECT_CLASS}
                                value={pageLocale}
                                onChange={(event) =>
                                    setPageLocale(event.target.value as AccessLinkLocale)
                                }
                            >
                                {ACCESS_LINK_LOCALES.map((code) => (
                                    <option
                                        key={code}
                                        value={code}
                                    >
                                        {code.toUpperCase()}
                                    </option>
                                ))}
                            </select>
                        </div>
                        {failed && (
                            <p
                                className="text-destructive text-sm"
                                role="alert"
                            >
                                {copy.createError}
                            </p>
                        )}
                        {siteUrlMissing && (
                            <p
                                className="text-destructive text-sm"
                                role="alert"
                            >
                                {copy.siteUrlMissing}
                            </p>
                        )}
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={close}
                            >
                                {copy.cancel}
                            </Button>
                            <Button
                                type="submit"
                                // In jsdom a click on a submit button does not reach the form's
                                // onSubmit (same as the config page); Enter still does.
                                onClick={(event) => {
                                    event.preventDefault();
                                    void form.handleSubmit();
                                }}
                                disabled={create.isPending}
                            >
                                {create.isPending ? copy.creating : copy.create}
                            </Button>
                        </DialogFooter>
                    </form>
                ) : (
                    <div className="space-y-4">
                        <DialogHeader>
                            <DialogTitle>{copy.createdTitle}</DialogTitle>
                            <DialogDescription>{copy.createdWarning}</DialogDescription>
                        </DialogHeader>
                        <div className="space-y-1">
                            <Label htmlFor="created-link">{copy.linkField}</Label>
                            <Input
                                id="created-link"
                                readOnly
                                value={createdUrl}
                                onFocus={(event) => event.currentTarget.select()}
                            />
                        </div>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => void copyLink()}
                            >
                                {copied ? copy.copied : copy.copy}
                            </Button>
                            <Button
                                type="button"
                                onClick={close}
                            >
                                {copy.done}
                            </Button>
                        </DialogFooter>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
