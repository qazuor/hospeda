/**
 * AI Credentials Page
 *
 * Manages provider API credentials (masked display, create, rotate, delete).
 * NOT standard entity CRUD — each provider has at most one credential, and
 * operations are provider-scoped (rotate/delete by providerId).
 *
 * Uses Card-based layout instead of DataTable since the list is bounded
 * to 3 providers max.
 */

import { useTranslations } from '@repo/i18n';
import {
    AddIcon,
    AlertCircleIcon,
    DeleteIcon,
    EditIcon,
    LoaderIcon,
    RefreshIcon
} from '@repo/icons';
import {
    type AiProviderModel,
    getKnownProvider,
    KNOWN_PROVIDERS,
    type KnownProvider
} from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
    type AiCredentialMasked,
    type AiProviderId,
    getProviderLabel,
    useAiCredentialsQuery,
    useCreateAiCredentialMutation,
    useDeleteAiCredentialMutation,
    useRotateAiCredentialMutation,
    useSyncModelsPreflightMutation,
    useUpdateAiCredentialMutation
} from '@/features/ai-settings';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useToast } from '@/hooks/use-toast';
import { requireAiAccess } from '@/lib/ai-access';
import { describeError, getFriendlyErrorInfo, reportError } from '@/lib/errors';
import { readApiRefusal } from '@/lib/errors/read-api-refusal';
import { resolveCredentialModelsToPersist } from './-components/credential-models.utils';
import { describeSyncError, SyncModelsSection } from './-components/SyncModelsSection';

export const Route = createFileRoute('/_authed/ia/credenciales')({
    beforeLoad: ({ context }) => requireAiAccess(context),
    component: AiCredentialsPage
});

// ---------------------------------------------------------------------------
// Known providers metadata
// ---------------------------------------------------------------------------
//
// The curated `KNOWN_PROVIDERS` catalog + `getKnownProvider` lookup now live in
// `@repo/schemas` (`ai-provider-catalog.ts`, HOS-94) so the API's model-sync
// merge can consume the exact same curated metadata. Imported above.

const CUSTOM_OPTION_ID = '__custom__';

// ---------------------------------------------------------------------------
// Preflight sync helpers (BETA-129 part 1)
// ---------------------------------------------------------------------------
//
// Small local duplicates of `SyncModelsSection`'s badge/sort helpers — kept
// here rather than exported from that module so the edit-only component
// stays untouched. `describeSyncError` (the error-mapping logic) IS reused
// via import, since it is already exported and provider-agnostic.

/** Badge variant per merge source (mirrors `SyncModelsSection`'s mapping). */
function preflightBadgeVariant(
    source: AiProviderModel['source']
): 'default' | 'secondary' | 'success' {
    if (source === 'detected') return 'success';
    if (source === 'both') return 'default';
    return 'secondary';
}

/** Spanish badge label per merge source. */
function preflightBadgeLabel(source: AiProviderModel['source']): string {
    if (source === 'detected') return 'Nuevo';
    if (source === 'both') return 'Detectado + catálogo';
    return 'Catálogo';
}

/** Sorts the merged catalog curated-first (curated/both), then newly-detected-only. */
function sortPreflightModels(models: readonly AiProviderModel[]): AiProviderModel[] {
    return [...models].sort((a, b) => {
        const rank = (m: AiProviderModel) => (m.source === 'detected' ? 1 : 0);
        return rank(a) - rank(b);
    });
}

/**
 * Whether the "Sincronizar modelos" button should be enabled for the
 * create-credential form's current state.
 *
 * A key-requiring provider (or a fully custom one, which is treated the
 * same way since its requirements are unknown) needs a non-empty `apiKey`.
 * A known key-less provider (e.g. Ollama) needs a non-empty `baseURL`
 * instead, since that is how the request reaches it.
 */
function canSyncPreflightModels(input: {
    readonly known: KnownProvider | undefined;
    readonly apiKey: string;
    readonly baseURL: string;
}): boolean {
    const { known, apiKey, baseURL } = input;
    const needsApiKey = known ? known.needsApiKey : true;
    if (needsApiKey) {
        return apiKey.trim().length > 0;
    }
    return baseURL.trim().length > 0;
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/** Create credential dialog state. */
function CreateCredentialDialog() {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const createMutation = useCreateAiCredentialMutation();
    const preflightMutation = useSyncModelsPreflightMutation();
    const [open, setOpen] = useState(false);
    const [selectedProvider, setSelectedProvider] = useState('');
    const [customProvider, setCustomProvider] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [label, setLabel] = useState('');
    const [baseURL, setBaseURL] = useState('');
    const [selectedModels, setSelectedModels] = useState<string[]>([]);
    const [disabledModels, setDisabledModels] = useState<string[]>([]);
    const [newModel, setNewModel] = useState('');

    const isCustom = selectedProvider === CUSTOM_OPTION_ID;
    const effectiveProvider = isCustom ? customProvider.trim() : selectedProvider;
    const known = getKnownProvider(effectiveProvider);

    // Reset form when dialog opens/closes
    const changeOpen = (nextOpen: boolean) => {
        setOpen(nextOpen);
        if (!nextOpen) {
            setSelectedProvider('');
            setCustomProvider('');
            setApiKey('');
            setLabel('');
            setBaseURL('');
            setSelectedModels([]);
            setDisabledModels([]);
            setNewModel('');
            preflightMutation.reset();
        }
    };

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        // Every other field only shows up once a provider is chosen.
        isDirty: () => selectedProvider !== '',
        onOpenChange: changeOpen
    });

    // Auto-fill when a known provider is selected
    const handleProviderSelect = (value: string) => {
        setSelectedProvider(value);
        const meta = getKnownProvider(value);
        if (meta) {
            setBaseURL(meta.baseURL);
            setLabel(meta.label);
            setSelectedModels([]);
        } else {
            setBaseURL('');
            setLabel('');
            setSelectedModels([]);
        }
        // A synced preview from a previously-selected provider must never leak
        // into the newly-selected one's model list.
        preflightMutation.reset();
    };

    const toggleModel = (model: string) => {
        setDisabledModels((prev) =>
            prev.includes(model) ? prev.filter((m) => m !== model) : [...prev, model]
        );
    };

    /**
     * Toggles a model's enabled state in the POST-sync merged catalog
     * (BETA-129). Unlike `toggleModel` (pre-sync, `disabledModels`-driven),
     * this operates directly on `selectedModels` — the same
     * "membership = enabled" convention `SyncModelsSection` uses, and the one
     * actually persisted by `handleSubmit`'s `metadata.models`.
     */
    const togglePreflightModel = (model: string) => {
        setSelectedModels((prev) =>
            prev.includes(model) ? prev.filter((m) => m !== model) : [...prev, model]
        );
    };

    const addCustomModel = () => {
        const m = newModel.trim();
        if (!m || selectedModels.includes(m)) return;
        setSelectedModels((prev) => [...prev, m]);
        setNewModel('');
    };

    // ---------------------------------------------------------------------
    // Sync models BEFORE the credential is saved (BETA-129 part 1)
    // ---------------------------------------------------------------------

    const canSyncModels = canSyncPreflightModels({ known, apiKey, baseURL });

    const handleSyncModels = async () => {
        if (!effectiveProvider || !canSyncModels) return;
        try {
            await preflightMutation.mutateAsync({
                providerId: effectiveProvider,
                plaintextKey: apiKey.trim() || 'no-key-needed',
                ...(baseURL.trim() ? { baseURL: baseURL.trim() } : {})
            });
        } catch (err) {
            const { message } = describeSyncError(err, t);
            addToast({ title: 'Error al sincronizar modelos', message, variant: 'error' });
        }
    };

    const preflightResult = preflightMutation.data;
    const mergedPreflightModels = preflightResult
        ? sortPreflightModels(preflightResult.models)
        : null;

    const handleSubmit = async () => {
        if (!effectiveProvider) return;
        if (known ? known.needsApiKey && !apiKey : !apiKey) return;
        const modelsToPersist = resolveCredentialModelsToPersist({
            curatedModels: known?.models ?? [],
            selectedModels,
            disabledModels,
            hasSyncedPreview: Boolean(preflightMutation.data)
        });
        try {
            await createMutation.mutateAsync({
                providerId: effectiveProvider,
                plaintextKey: apiKey || 'no-key-needed',
                label: label || undefined,
                metadata: {
                    ...(baseURL ? { baseURL } : {}),
                    ...(modelsToPersist.length > 0 ? { models: modelsToPersist } : {})
                }
            });
            addToast({
                title: 'Credencial creada',
                message: `Credencial de ${getProviderLabel(effectiveProvider)} creada correctamente.`,
                variant: 'success'
            });
            changeOpen(false);
        } catch (err) {
            addToast({
                title: 'Error al crear',
                message: describeError({
                    error: err,
                    t,
                    fallback: 'No se pudo crear la credencial.'
                }),
                variant: 'error'
            });
        }
    };

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogTrigger asChild>
                <Button>
                    <AddIcon className="mr-2 h-4 w-4" />
                    Agregar proveedor
                </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Agregar proveedor de IA</DialogTitle>
                    <DialogDescription>
                        Seleccioná un proveedor conocido o agregá uno personalizado.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    {/* Provider selector */}
                    <div>
                        <Label>Proveedor</Label>
                        <Select
                            value={selectedProvider}
                            onValueChange={handleProviderSelect}
                        >
                            <SelectTrigger className="mt-2">
                                <SelectValue placeholder="Seleccioná un proveedor..." />
                            </SelectTrigger>
                            <SelectContent className="z-[1001]">
                                {KNOWN_PROVIDERS.map((p) => (
                                    <SelectItem
                                        key={p.id}
                                        value={p.id}
                                    >
                                        {p.label}
                                    </SelectItem>
                                ))}
                                <SelectItem value={CUSTOM_OPTION_ID}>
                                    + Proveedor personalizado
                                </SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    {/* Custom provider ID input */}
                    {isCustom && (
                        <div>
                            <Label htmlFor="custom-provider-id">ID del proveedor</Label>
                            <Input
                                id="custom-provider-id"
                                value={customProvider}
                                onChange={(e) => setCustomProvider(e.target.value)}
                                placeholder="mi-proveedor, local-llm..."
                                className="mt-2"
                            />
                            <p className="mt-1 text-muted-foreground text-xs">
                                Cualquier ID. Si es una API compatible con OpenAI, ingresá la base
                                URL.
                            </p>
                        </div>
                    )}

                    {/* API Key */}
                    {selectedProvider && (
                        <div>
                            <Label htmlFor="create-api-key">API Key</Label>
                            <Input
                                id="create-api-key"
                                type="password"
                                value={apiKey}
                                onChange={(e) => setApiKey(e.target.value)}
                                placeholder={known?.apiKeyPlaceholder ?? 'sk-...'}
                                className="mt-2"
                            />
                            {known?.keyUrl && (
                                <p className="mt-1 text-xs">
                                    <a
                                        href={known.keyUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-primary underline-offset-2 hover:underline"
                                    >
                                        Obtener key →
                                    </a>
                                </p>
                            )}
                        </div>
                    )}

                    {/* Base URL */}
                    {selectedProvider && (
                        <div>
                            <Label htmlFor="create-base-url">Base URL</Label>
                            <Input
                                id="create-base-url"
                                value={baseURL}
                                onChange={(e) => setBaseURL(e.target.value)}
                                placeholder={known?.baseURL ?? 'https://api.example.com/v1'}
                                className="mt-2"
                            />
                            <p className="mt-1 text-muted-foreground text-xs">
                                {isCustom
                                    ? 'Para APIs compatibles con OpenAI, ingresá la URL base.'
                                    : 'Podés modificarla si usás un proxy o endpoint personalizado.'}
                            </p>
                        </div>
                    )}

                    {/* Label */}
                    {selectedProvider && (
                        <div>
                            <Label htmlFor="create-label">Etiqueta (opcional)</Label>
                            <Input
                                id="create-label"
                                value={label}
                                onChange={(e) => setLabel(e.target.value)}
                                placeholder="Mi key de producción"
                                className="mt-2"
                            />
                        </div>
                    )}

                    {/* Model selector (only for known providers) */}
                    {known && (
                        <div className="border-t pt-4">
                            <div className="mb-3 flex items-center justify-between gap-4">
                                <div>
                                    <Label>Modelos habilitados</Label>
                                    <p className="mt-1 text-muted-foreground text-xs">
                                        {mergedPreflightModels
                                            ? 'Resultado de la sincronización con el proveedor.'
                                            : 'Activá los modelos que querés habilitar para este proveedor.'}
                                    </p>
                                </div>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={handleSyncModels}
                                    disabled={!canSyncModels || preflightMutation.isPending}
                                >
                                    {preflightMutation.isPending ? (
                                        <LoaderIcon className="mr-2 h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                        <RefreshIcon className="mr-2 h-3.5 w-3.5" />
                                    )}
                                    Sincronizar modelos
                                </Button>
                            </div>

                            {preflightMutation.isPending && (
                                <p className="mb-3 text-muted-foreground text-xs">
                                    Sincronizando modelos con el proveedor...
                                </p>
                            )}

                            <div className="grid gap-2">
                                {mergedPreflightModels ? (
                                    <>
                                        {/* Post-sync: merged detected/curated/both catalog (BETA-129) */}
                                        {mergedPreflightModels.map((model) => {
                                            const isEnabled = selectedModels.includes(model.id);
                                            return (
                                                <div
                                                    key={model.id}
                                                    className="flex items-center justify-between rounded-md border p-2 hover:bg-muted/50"
                                                >
                                                    <div className="flex items-center gap-2">
                                                        <span className="font-mono text-xs">
                                                            {model.id}
                                                        </span>
                                                        <Badge
                                                            variant={preflightBadgeVariant(
                                                                model.source
                                                            )}
                                                            className="text-[10px]"
                                                        >
                                                            {preflightBadgeLabel(model.source)}
                                                        </Badge>
                                                        {model.capabilityHint === 'uncertain' && (
                                                            <Badge
                                                                variant="outline"
                                                                className="text-[10px] text-muted-foreground"
                                                            >
                                                                Sin confirmar
                                                            </Badge>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <Switch
                                                            checked={isEnabled}
                                                            onCheckedChange={() =>
                                                                togglePreflightModel(model.id)
                                                            }
                                                        />
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                                                            onClick={() =>
                                                                setSelectedModels((prev) =>
                                                                    prev.filter(
                                                                        (m) => m !== model.id
                                                                    )
                                                                )
                                                            }
                                                        >
                                                            <DeleteIcon className="h-3 w-3" />
                                                        </Button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {/* Custom models not covered by the merged catalog */}
                                        {selectedModels
                                            .filter(
                                                (m) =>
                                                    !mergedPreflightModels.some((mm) => mm.id === m)
                                            )
                                            .map((model) => (
                                                <div
                                                    key={model}
                                                    className="flex items-center justify-between rounded-md border border-dashed p-2"
                                                >
                                                    <span className="font-mono text-xs">
                                                        {model}
                                                    </span>
                                                    <div className="flex items-center gap-2">
                                                        <Switch
                                                            checked={true}
                                                            onCheckedChange={() =>
                                                                togglePreflightModel(model)
                                                            }
                                                        />
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                                                            onClick={() =>
                                                                setSelectedModels((prev) =>
                                                                    prev.filter((m) => m !== model)
                                                                )
                                                            }
                                                        >
                                                            <DeleteIcon className="h-3 w-3" />
                                                        </Button>
                                                    </div>
                                                </div>
                                            ))}
                                    </>
                                ) : (
                                    <>
                                        {/* Pre-sync: curated fallback (unchanged existing behavior) */}
                                        {known.models.map((model) => {
                                            const isEnabled = !disabledModels.includes(model);
                                            return (
                                                <div
                                                    key={model}
                                                    className="flex items-center justify-between rounded-md border p-2 hover:bg-muted/50"
                                                >
                                                    <span className="font-mono text-xs">
                                                        {model}
                                                    </span>
                                                    <div className="flex items-center gap-2">
                                                        <Switch
                                                            checked={isEnabled}
                                                            onCheckedChange={() =>
                                                                toggleModel(model)
                                                            }
                                                        />
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                                                            onClick={() =>
                                                                setSelectedModels((prev) =>
                                                                    prev.filter((m) => m !== model)
                                                                )
                                                            }
                                                        >
                                                            <DeleteIcon className="h-3 w-3" />
                                                        </Button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {/* Custom models (added by user) */}
                                        {selectedModels
                                            .filter((m) => !known.models.includes(m))
                                            .map((model) => {
                                                const isEnabled = !disabledModels.includes(model);
                                                return (
                                                    <div
                                                        key={model}
                                                        className="flex items-center justify-between rounded-md border border-dashed p-2"
                                                    >
                                                        <span className="font-mono text-xs">
                                                            {model}
                                                        </span>
                                                        <div className="flex items-center gap-2">
                                                            <Switch
                                                                checked={isEnabled}
                                                                onCheckedChange={() =>
                                                                    toggleModel(model)
                                                                }
                                                            />
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                size="sm"
                                                                className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                                                                onClick={() =>
                                                                    setSelectedModels((prev) =>
                                                                        prev.filter(
                                                                            (m) => m !== model
                                                                        )
                                                                    )
                                                                }
                                                            >
                                                                <DeleteIcon className="h-3 w-3" />
                                                            </Button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                    </>
                                )}
                            </div>
                            {/* Add custom model */}
                            <div className="mt-3 flex items-end gap-2">
                                <div className="flex-1">
                                    <Input
                                        value={newModel}
                                        onChange={(e) => setNewModel(e.target.value)}
                                        placeholder="Agregar modelo no listado..."
                                        className="h-8 text-xs"
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                addCustomModel();
                                            }
                                        }}
                                    />
                                </div>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={addCustomModel}
                                    disabled={!newModel.trim()}
                                >
                                    Agregar
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => handleOpenChange(false)}
                        disabled={createMutation.isPending}
                    >
                        Cancelar
                    </Button>
                    <Button
                        onClick={handleSubmit}
                        disabled={
                            !effectiveProvider ||
                            (known ? known.needsApiKey && !apiKey : !apiKey) ||
                            createMutation.isPending
                        }
                    >
                        {createMutation.isPending && (
                            <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />
                        )}
                        Crear
                    </Button>
                </DialogFooter>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}

/** Rotate credential dialog state. */
function RotateCredentialDialog({
    providerId,
    currentLabel
}: {
    readonly providerId: AiProviderId;
    readonly currentLabel: string | null;
}) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const rotateMutation = useRotateAiCredentialMutation();
    const [open, setOpen] = useState(false);
    const [newKey, setNewKey] = useState('');

    const changeOpen = (nextOpen: boolean) => {
        setOpen(nextOpen);
        setNewKey('');
    };

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => newKey !== '',
        onOpenChange: changeOpen
    });

    const handleSubmit = async () => {
        try {
            await rotateMutation.mutateAsync({
                providerId,
                payload: { newPlaintextKey: newKey }
            });
            addToast({
                title: 'Clave rotada',
                message: `La clave de ${getProviderLabel(providerId)} se actualizó correctamente.`,
                variant: 'success'
            });
            changeOpen(false);
        } catch (err) {
            addToast({
                title: 'Error al rotar',
                message: describeError({ error: err, t, fallback: 'No se pudo rotar la clave.' }),
                variant: 'error'
            });
        }
    };

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogTrigger asChild>
                <Button
                    variant="outline"
                    size="sm"
                >
                    Rotar clave
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Rotar clave — {getProviderLabel(providerId)}</DialogTitle>
                    <DialogDescription>
                        {currentLabel
                            ? `Reemplaza la clave actual de "${currentLabel}".`
                            : 'Reemplaza la clave actual de este proveedor.'}
                    </DialogDescription>
                </DialogHeader>
                <div>
                    <Label htmlFor={`rotate-key-${providerId}`}>Nueva API Key</Label>
                    <Input
                        id={`rotate-key-${providerId}`}
                        type="password"
                        value={newKey}
                        onChange={(e) => setNewKey(e.target.value)}
                        placeholder="sk-..."
                        className="mt-2"
                    />
                </div>
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => handleOpenChange(false)}
                        disabled={rotateMutation.isPending}
                    >
                        Cancelar
                    </Button>
                    <Button
                        onClick={handleSubmit}
                        disabled={!newKey || rotateMutation.isPending}
                    >
                        {rotateMutation.isPending && (
                            <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />
                        )}
                        Rotar
                    </Button>
                </DialogFooter>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}

/** Edit credential metadata dialog. */
export function EditCredentialDialog({ credential }: { readonly credential: AiCredentialMasked }) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const updateMutation = useUpdateAiCredentialMutation();
    const [open, setOpen] = useState(false);
    const [label, setLabel] = useState('');
    const [baseURL, setBaseURL] = useState('');
    const [selectedModels, setSelectedModels] = useState<string[]>([]);
    const [newApiKey, setNewApiKey] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const [fieldError, setFieldError] = useState<'key' | 'url' | null>(null);

    const known = getKnownProvider(credential.providerId);
    const stored = credential.metadata?.baseURL;
    const storedURL = typeof stored === 'string' ? stored.trim() : '';
    const origin = (value: string) => {
        const effective = value || known?.baseURL || '';
        return URL.canParse(effective) ? new URL(effective).origin : effective;
    };
    const needsKey = fieldError === 'key' || origin(storedURL) !== origin(baseURL.trim());
    const keyHint = t('admin-ai.credentials.edit.newHostKey');

    const storedLabel = credential.label ?? '';
    const storedBaseURL = typeof stored === 'string' ? stored : '';
    const storedModels = Array.isArray(credential.metadata?.models)
        ? (credential.metadata.models as string[])
        : [];

    // Pre-fill from credential metadata when dialog opens
    const changeOpen = (nextOpen: boolean) => {
        if (isSaving) return;
        setOpen(nextOpen);
        setNewApiKey('');
        setFieldError(null);
        if (nextOpen) {
            setLabel(storedLabel);
            setBaseURL(storedBaseURL);
            setSelectedModels(storedModels);
        }
    };

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        // While saving, `changeOpen` refuses to close: nothing to ask.
        isDirty: () =>
            !isSaving &&
            (label !== storedLabel ||
                baseURL !== storedBaseURL ||
                newApiKey !== '' ||
                selectedModels.length !== storedModels.length ||
                selectedModels.some((model) => !storedModels.includes(model))),
        onOpenChange: changeOpen
    });

    const handleSubmit = async () => {
        if (isSaving || (needsKey && !newApiKey.trim())) return;
        setIsSaving(true);
        try {
            const trimmedNewKey = newApiKey.trim();
            const metadata: Record<string, unknown> = { ...credential.metadata };
            if (baseURL.trim() || storedURL) metadata.baseURL = baseURL.trim();
            if (selectedModels.length > 0 || 'models' in metadata) metadata.models = selectedModels;

            await updateMutation.mutateAsync({
                providerId: credential.providerId,
                payload: {
                    label: label || undefined,
                    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
                    ...(needsKey ? { plaintextKey: trimmedNewKey } : {})
                }
            });
            addToast({
                title: 'Credencial actualizada',
                message: `Los metadatos de ${getProviderLabel(credential.providerId)} se actualizaron.`,
                variant: 'success'
            });
            setOpen(false);
            setNewApiKey('');
        } catch (err) {
            const reason = readApiRefusal(err)?.reason;
            if (
                reason === 'AI_KEY_REQUIRED_FOR_NEW_HOST' ||
                reason === 'AI_PROVIDER_URL_NOT_ALLOWED'
            ) {
                setFieldError(reason === 'AI_KEY_REQUIRED_FOR_NEW_HOST' ? 'key' : 'url');
                return;
            }
            addToast({
                title: 'Error al actualizar',
                message: t('admin-ai.credentials.edit.updateError'),
                variant: 'error'
            });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogTrigger asChild>
                <Button
                    variant="outline"
                    size="sm"
                >
                    <EditIcon className="mr-1 h-3.5 w-3.5" />
                    Editar
                </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Editar — {getProviderLabel(credential.providerId)}</DialogTitle>
                    <DialogDescription>
                        {t('admin-ai.credentials.edit.description')}
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    {/* Label */}
                    <div>
                        <Label htmlFor={`edit-label-${credential.providerId}`}>Etiqueta</Label>
                        <Input
                            id={`edit-label-${credential.providerId}`}
                            value={label}
                            onChange={(e) => setLabel(e.target.value)}
                            placeholder="Mi key de producción"
                            className="mt-2"
                        />
                    </div>

                    {/* Base URL */}
                    <div>
                        <Label htmlFor={`edit-base-url-${credential.providerId}`}>Base URL</Label>
                        <Input
                            id={`edit-base-url-${credential.providerId}`}
                            value={baseURL}
                            onChange={(e) => {
                                setBaseURL(e.target.value);
                                setFieldError(null);
                                setNewApiKey('');
                            }}
                            aria-invalid={fieldError === 'url'}
                            placeholder={known?.baseURL ?? 'https://api.example.com/v1'}
                            className="mt-2"
                        />
                        {fieldError === 'url' && (
                            <p role="alert">{t('admin-ai.credentials.edit.urlNotAllowed')}</p>
                        )}
                    </div>

                    {needsKey && (
                        <div>
                            <Label htmlFor={`edit-api-key-${credential.providerId}`}>
                                {t('admin-ai.credentials.edit.hostKeyLabel')}
                            </Label>
                            <Input
                                id={`edit-api-key-${credential.providerId}`}
                                type="password"
                                required
                                autoComplete="new-password"
                                aria-invalid={fieldError === 'key'}
                                aria-describedby={`edit-api-key-hint-${credential.providerId}`}
                                value={newApiKey}
                                onChange={(e) => setNewApiKey(e.target.value)}
                                placeholder={known?.apiKeyPlaceholder ?? 'sk-...'}
                                className="mt-2"
                            />
                            <p
                                id={`edit-api-key-hint-${credential.providerId}`}
                                className="mt-1 text-muted-foreground text-xs"
                            >
                                {keyHint}
                            </p>
                        </div>
                    )}

                    {/* Model selector — sync + curated/detected/both list (HOS-94) */}
                    {known && (
                        <SyncModelsSection
                            providerId={credential.providerId}
                            curatedModels={known.models}
                            selectedModels={selectedModels}
                            onSelectedModelsChange={setSelectedModels}
                        />
                    )}
                </div>
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => handleOpenChange(false)}
                        disabled={isSaving}
                    >
                        Cancelar
                    </Button>
                    <Button
                        onClick={handleSubmit}
                        disabled={isSaving || (needsKey && !newApiKey.trim())}
                    >
                        {isSaving && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
                        Guardar
                    </Button>
                </DialogFooter>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}

/** Delete credential dialog state. */
function DeleteCredentialDialog({
    providerId,
    currentLabel
}: {
    readonly providerId: AiProviderId;
    readonly currentLabel: string | null;
}) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const deleteMutation = useDeleteAiCredentialMutation();
    const [open, setOpen] = useState(false);

    const handleDelete = async () => {
        try {
            await deleteMutation.mutateAsync(providerId);
            addToast({
                title: 'Credencial eliminada',
                message: `La credencial de ${getProviderLabel(providerId)} se eliminó.`,
                variant: 'success'
            });
            setOpen(false);
        } catch (err) {
            addToast({
                title: 'Error al eliminar',
                message: describeError({
                    error: err,
                    t,
                    fallback: 'No se pudo eliminar la credencial.'
                }),
                variant: 'error'
            });
        }
    };

    return (
        <Dialog
            open={open}
            onOpenChange={setOpen}
        >
            <DialogTrigger asChild>
                <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                >
                    <DeleteIcon className="h-4 w-4" />
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Eliminar credencial</DialogTitle>
                    <DialogDescription>
                        ¿Eliminar la credencial de {getProviderLabel(providerId)}
                        {currentLabel ? ` ("${currentLabel}")` : ''}? Esta acción no se puede
                        deshacer.
                    </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                    <DialogClose asChild>
                        <Button
                            variant="outline"
                            disabled={deleteMutation.isPending}
                        >
                            Cancelar
                        </Button>
                    </DialogClose>
                    <Button
                        variant="destructive"
                        onClick={handleDelete}
                        disabled={deleteMutation.isPending}
                    >
                        {deleteMutation.isPending && (
                            <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />
                        )}
                        Eliminar
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ---------------------------------------------------------------------------
// Credential card
// ---------------------------------------------------------------------------

function CredentialCard({ credential }: { readonly credential: AiCredentialMasked }) {
    return (
        <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <div>
                    <CardTitle className="text-lg">
                        {getProviderLabel(credential.providerId)}
                    </CardTitle>
                    <CardDescription>{credential.label ?? 'Sin etiqueta'}</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                    <EditCredentialDialog credential={credential} />
                    <RotateCredentialDialog
                        providerId={credential.providerId}
                        currentLabel={credential.label}
                    />
                    <DeleteCredentialDialog
                        providerId={credential.providerId}
                        currentLabel={credential.label}
                    />
                </div>
            </CardHeader>
            <CardContent>
                <dl className="grid gap-4 text-sm md:grid-cols-3">
                    <div>
                        <dt className="text-muted-foreground">ID</dt>
                        <dd className="font-mono text-xs">{credential.id}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">Proveedor</dt>
                        <dd>{credential.providerId}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">Creado</dt>
                        <dd>{new Date(credential.createdAt).toLocaleDateString('es-AR')}</dd>
                    </div>
                </dl>
            </CardContent>
        </Card>
    );
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

function AiCredentialsPage() {
    const { data: credentials, isLoading, error } = useAiCredentialsQuery();

    // Report load errors to Sentry
    useEffect(() => {
        if (error) {
            reportError({
                error,
                source: 'AiCredentialsPage',
                tags: { feature: 'ai', surface: 'credentials-load' }
            });
        }
    }, [error]);

    if (isLoading) {
        return (
            <SidebarPageLayout>
                <div className="flex items-center justify-center py-12">
                    <LoaderIcon className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
            </SidebarPageLayout>
        );
    }

    if (error) {
        const friendlyError = getFriendlyErrorInfo(error);
        return (
            <SidebarPageLayout>
                <div className="space-y-6">
                    <div>
                        <h1 className="mb-2 font-bold text-2xl">Credenciales IA</h1>
                        <p className="text-muted-foreground">
                            Gestiona las API keys de los proveedores de IA.
                        </p>
                    </div>
                    <Card className="border-destructive/30 bg-destructive/5">
                        <CardContent className="py-8">
                            <div className="flex items-start gap-3">
                                <AlertCircleIcon className="mt-0.5 h-5 w-5 text-destructive" />
                                <div>
                                    <p className="font-medium text-destructive">
                                        {friendlyError.title}
                                    </p>
                                    <p className="mt-1 text-destructive text-sm">
                                        {friendlyError.description}
                                    </p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            </SidebarPageLayout>
        );
    }

    const credentialList = credentials ?? [];

    return (
        <SidebarPageLayout>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="mb-2 font-bold text-2xl">Credenciales IA</h1>
                        <p className="text-muted-foreground">
                            Gestiona las API keys de los proveedores de IA. Las claves se almacenan
                            de forma segura y se muestran enmascaradas.
                        </p>
                    </div>
                    <CreateCredentialDialog />
                </div>

                {/* Existing credentials */}
                {credentialList.length > 0 ? (
                    <div className="space-y-4">
                        {credentialList.map((cred) => (
                            <CredentialCard
                                key={cred.id}
                                credential={cred}
                            />
                        ))}
                    </div>
                ) : (
                    <Card>
                        <CardContent className="py-8 text-center">
                            <p className="text-muted-foreground">
                                No hay credenciales configuradas. Agrega una para comenzar a usar
                                IA.
                            </p>
                        </CardContent>
                    </Card>
                )}
            </div>
        </SidebarPageLayout>
    );
}
