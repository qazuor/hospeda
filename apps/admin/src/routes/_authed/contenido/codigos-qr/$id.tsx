/**
 * QR-code detail (HOS-981 PR 3).
 *
 * Shows the symbol next to what it encodes. The two are worth seeing together:
 * the image goes on paper and the URL under it never changes, while the
 * destination beside it is the part an operator is free to move.
 */

import { PermissionEnum, QrCodeFormatEnum } from '@repo/schemas';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { DeleteConfirmDialog } from '@/components/shared/DeleteConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/components/ui/ToastProvider';
import {
    useDeleteQrCode,
    useDownloadQrCode,
    useQrCodeDetail,
    useQrCodePreview
} from '@/features/qr-codes/hooks/useQrCodes';
import { useTranslations } from '@/hooks/use-translations';
import { formatShortDate } from '@/lib/format-helpers';

export const Route = createFileRoute('/_authed/contenido/codigos-qr/$id')({
    component: QrCodeDetailPage
});

function QrCodeDetailPage() {
    const { id } = Route.useParams();
    const { t, locale } = useTranslations();
    const navigate = useNavigate();
    const { addToast } = useToast();

    const { data: qrCode, isLoading } = useQrCodeDetail(id);
    const { data: preview } = useQrCodePreview(id);
    const downloadMutation = useDownloadQrCode();
    const deleteMutation = useDeleteQrCode();
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

    /**
     * Fetches the image and hands it to the browser as a file.
     *
     * The anchor is created and clicked rather than rendered because the
     * download endpoint is authenticated: a static `href` would have the browser
     * fetch it without the session, and the operator would save a JSON error.
     */
    const handleDownload = async (format: QrCodeFormatEnum) => {
        try {
            const result = await downloadMutation.mutateAsync({ id, format });
            const anchor = document.createElement('a');
            anchor.href = result.dataUrl;
            anchor.download = result.filename;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
        } catch {
            addToast({ message: t('admin-qr-codes.download.failed'), variant: 'error' });
        }
    };

    const handleDelete = () => {
        setDeleteDialogOpen(true);
    };

    const confirmDelete = async () => {
        setDeleteDialogOpen(false);
        try {
            await deleteMutation.mutateAsync(id);
            addToast({ message: t('admin-qr-codes.messages.deleted'), variant: 'success' });
            navigate({ to: '/contenido/codigos-qr' });
        } catch {
            addToast({ message: t('admin-qr-codes.messages.deleteError'), variant: 'error' });
        }
    };

    if (isLoading) {
        return <div className="p-8 text-muted-foreground">{t('admin-common.states.loading')}</div>;
    }

    if (!qrCode) {
        return (
            <div className="p-8 text-muted-foreground">{t('admin-qr-codes.messages.notFound')}</div>
        );
    }

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.QR_CODE_VIEW]}>
            <div className="container mx-auto max-w-4xl py-8">
                <div className="mb-8 flex items-start justify-between gap-4">
                    <div>
                        <h1 className="font-bold text-3xl">{qrCode.label}</h1>
                        <p className="font-mono text-muted-foreground">{qrCode.slug}</p>
                    </div>
                    <div className="flex gap-2">
                        <Button asChild>
                            <Link
                                to="/contenido/codigos-qr/$id/edit"
                                params={{ id: qrCode.id }}
                            >
                                {t('admin-qr-codes.actions.edit')}
                            </Link>
                        </Button>
                        <Button
                            variant="outline"
                            asChild
                        >
                            <Link to="/contenido/codigos-qr">
                                {t('admin-qr-codes.actions.backToList')}
                            </Link>
                        </Button>
                    </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t('admin-qr-codes.detail')}</CardTitle>
                            <CardDescription>{qrCode.description || '—'}</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4 text-sm">
                            <div>
                                <div className="font-medium">
                                    {t('admin-qr-codes.columns.targetUrl')}
                                </div>
                                <div className="break-all text-muted-foreground">
                                    {qrCode.targetUrl}
                                </div>
                            </div>
                            <div className="flex items-center justify-between">
                                <span>{t('admin-qr-codes.columns.isActive')}</span>
                                <Badge variant={qrCode.isActive ? 'success' : 'secondary'}>
                                    {qrCode.isActive
                                        ? t('admin-qr-codes.status.active')
                                        : t('admin-qr-codes.status.inactive')}
                                </Badge>
                            </div>
                            <div className="flex items-center justify-between">
                                <span>{t('admin-qr-codes.columns.source')}</span>
                                <span className="text-muted-foreground">
                                    {t(`admin-qr-codes.source.${qrCode.source}`)}
                                </span>
                            </div>
                            <div className="flex items-center justify-between">
                                <span>{t('admin-qr-codes.columns.createdAt')}</span>
                                <span className="text-muted-foreground">
                                    {formatShortDate({ date: qrCode.createdAt, locale })}
                                </span>
                            </div>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <CardTitle>{t('admin-qr-codes.download.title')}</CardTitle>
                            <CardDescription>{t('admin-qr-codes.download.help')}</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            {preview?.dataUrl ? (
                                <img
                                    src={preview.dataUrl}
                                    alt={qrCode.label}
                                    className="h-48 w-48 border bg-white"
                                />
                            ) : null}

                            {preview?.scanUrl ? (
                                <div className="text-sm">
                                    <div className="font-medium">
                                        {t('admin-qr-codes.download.scanUrl')}
                                    </div>
                                    <div className="break-all font-mono text-muted-foreground">
                                        {preview.scanUrl}
                                    </div>
                                </div>
                            ) : null}

                            <div className="flex flex-wrap gap-2">
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={downloadMutation.isPending}
                                    onClick={() => handleDownload(QrCodeFormatEnum.SVG)}
                                >
                                    {t('admin-qr-codes.download.svg')}
                                </Button>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={downloadMutation.isPending}
                                    onClick={() => handleDownload(QrCodeFormatEnum.PNG)}
                                >
                                    {t('admin-qr-codes.download.png')}
                                </Button>
                                <Button
                                    variant="destructive"
                                    size="sm"
                                    disabled={deleteMutation.isPending}
                                    onClick={handleDelete}
                                >
                                    {t('admin-qr-codes.actions.delete')}
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </div>

                <DeleteConfirmDialog
                    subject={{ name: qrCode.label }}
                    open={deleteDialogOpen}
                    onOpenChange={setDeleteDialogOpen}
                    title={t('admin-qr-codes.actions.delete')}
                    description={t('admin-qr-codes.messages.deleteConfirm')}
                    cancelLabel={t('admin-qr-codes.actions.cancel')}
                    confirmLabel={t('admin-qr-codes.actions.delete')}
                    onConfirm={confirmDelete}
                />
            </div>
        </RoutePermissionGuard>
    );
}
