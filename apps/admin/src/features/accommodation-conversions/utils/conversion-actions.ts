/**
 * The rules of the actions of a conversion (HOS-55, U13.15): what each status allows, why sending or
 * applying is not possible now, and what to tell once an action was asked for.
 */
import type {
    AccommodationConversionStatus,
    ConversionAdminDetail,
    ConversionPreviewResponse
} from '@repo/schemas';
import type { AdminTranslate } from '@/features/accommodations/utils/unit-errors';
import { mayHaveHappened, UnitWriteError } from '@/features/accommodations/utils/unit-write-error';
import { isApiError, readApiRefusal } from '@/lib/errors';
import { describeConversionError } from './conversion-errors';

const ROOT = 'admin-pages.accommodationConversions';

/** What can be asked for a conversion from the panel. */
export type ConversionAction = 'send' | 'cancel' | 'apply';

/** The actions of each status, as the transitions of the API allow them. */
export const CONVERSION_ACTIONS: Readonly<
    Record<AccommodationConversionStatus, readonly ConversionAction[]>
> = {
    REQUESTED: ['cancel'],
    PREPARED: ['send', 'cancel'],
    SENT: ['cancel'],
    ACCEPTED: ['apply', 'cancel'],
    APPLIED: [],
    DECLINED: [],
    CANCELLED: []
};

/** Where each action leaves a conversion. */
const LEAVES: Readonly<Record<ConversionAction, AccommodationConversionStatus>> = {
    send: 'SENT',
    cancel: 'CANCELLED',
    apply: 'APPLIED'
};

/** What the person is looking at. Two equal ones are the same conversion and the same preview. */
export interface ShownConversion {
    readonly status: AccommodationConversionStatus;
    readonly preparedAt: number | null;
    readonly listings: readonly (readonly [id: string, name: string, isTarget: boolean])[];
    readonly preview: { readonly preview: unknown; readonly planHash: string | null } | null;
}

/** Takes of a conversion and its preview what an action is asked about. */
export function readShown({
    detail,
    preview
}: {
    readonly detail: ConversionAdminDetail;
    readonly preview: {
        readonly preview: ConversionPreviewResponse;
        readonly planHash: string | null;
    } | null;
}): ShownConversion {
    return {
        status: detail.status,
        preparedAt: detail.preparedAt?.getTime() ?? null,
        listings: detail.listings.map(({ id, name, isTarget }) => [id, name, isTarget] as const),
        preview: preview ? { preview: preview.preview, planHash: preview.planHash } : null
    };
}

/** What the editor of the plan has on the screen. */
export type EditorState =
    /** There is no editor: nothing on the screen but what was saved. */
    | 'none'
    /** It is being opened. */
    | 'loading'
    | {
          /** What it shows is not what is saved. */
          readonly isUnsaved: boolean;
          /** The date of the saved plan it was written over. */
          readonly preparedAt: number | null;
          readonly status: AccommodationConversionStatus;
      };

/** Why sending and applying are not possible now. */
export type BlockReason =
    | 'unread'
    | 'noPlan'
    | 'editorLoading'
    | 'unsaved'
    | 'checking'
    | 'otherVersion'
    | 'planOutdated'
    | 'noPreview'
    | 'outdatedAcceptance'
    | 'impediments';

/**
 * Why the conversion cannot be sent or applied now, or `null` when it can. The order matters: what
 * the person can do something about first, and nothing is judged on what is being read.
 */
export function readBlock({
    detail,
    isUnread,
    isReading,
    preview,
    previewError,
    previewHash,
    editor
}: {
    readonly detail: ConversionAdminDetail;
    /** The conversion on the screen may not be how it is now. */
    readonly isUnread: boolean;
    readonly isReading: boolean;
    readonly preview: ConversionPreviewResponse | undefined;
    readonly previewError: unknown;
    /** The plan as the listings are now. Another than the accepted one cannot be applied. */
    readonly previewHash: string | null;
    readonly editor: EditorState;
}): BlockReason | null {
    if (isUnread) return 'unread';
    if (detail.plan === null) return 'noPlan';
    if (editor === 'loading') return 'editorLoading';
    if (editor !== 'none' && editor.isUnsaved) return 'unsaved';
    if (isReading) return 'checking';
    if (editor !== 'none' && editor.preparedAt !== (detail.preparedAt?.getTime() ?? null)) {
        return 'otherVersion';
    }
    if (previewError) {
        return readApiRefusal(previewError)?.status === 409 ? 'planOutdated' : 'noPreview';
    }
    if (!preview) return 'noPreview';
    if (detail.status === 'ACCEPTED' && previewHash !== detail.planHash)
        return 'outdatedAcceptance';
    return preview.impediments.length > 0 ? 'impediments' : null;
}

/** What asking for an action gave. */
export interface ActionResult {
    /**
     * `done`: the API did it. `failed`: it was sent and refused, or nobody answered. `changed`: not
     * sent, it is not what was on the screen. `unread`: not sent, that could not be checked.
     */
    readonly kind: 'done' | 'failed' | 'changed' | 'unread';
    readonly action: ConversionAction;
    readonly error: unknown;
    /** The conversion read afterwards, or `null` when it could not be read. */
    readonly detail: ConversionAdminDetail | null;
}

/** Whether the screen may not be showing how the conversion was left. */
export function isUnresolved({ kind, detail }: ActionResult): boolean {
    return (kind === 'done' || kind === 'failed') && detail === null;
}

/** What to tell about an action. */
export interface ActionNotice {
    /** `info` is not an error, whatever was asked for. */
    readonly tone: 'info' | 'error';
    readonly messages: readonly string[];
}

/** The texts of what an action gave. */
type OutcomeKey =
    | 'alreadySent'
    | 'alreadyApplied'
    | 'planRequired'
    | 'busy'
    | 'notAccepted'
    | 'backToPrepared'
    | 'stale'
    | 'forbidden'
    | 'notFound'
    | 'unconfirmed'
    | `unanswered.${ConversionAction}`;

/** The text of a refusal of the API, or of no answer. */
function describeFailure({
    result: { action, error, detail },
    t
}: {
    readonly result: ActionResult;
    readonly t: AdminTranslate;
}): ActionNotice {
    const say = (key: OutcomeKey, tone: ActionNotice['tone'] = 'error'): ActionNotice => ({
        tone,
        messages: [t(`${ROOT}.outcome.${key}`)]
    });
    const refusal = readApiRefusal(error);
    switch (refusal?.reason ?? refusal?.code) {
        case 'CONVERSION_ALREADY_APPLIED':
            return say('alreadyApplied', 'info');
        case 'CONVERSION_PLAN_REQUIRED':
            return say('planRequired');
        case 'CONVERSION_APPLY_BUSY':
            return say('busy');
        case 'CONVERSION_NOT_ACCEPTED':
            return say('notAccepted');
        case 'CONVERSION_STALE':
            return say(
                action === 'apply' && detail?.status === 'PREPARED' ? 'backToPrepared' : 'stale'
            );
    }
    if (isApiError(error) && error.status === 403) return say('forbidden');
    if (isApiError(error) && error.status === 404) return say('notFound');
    // The answer of a proxy, a server failure or none at all: it may have been done.
    if (mayHaveHappened(error)) {
        if (!detail) return say('unconfirmed');
        if (detail.status === LEAVES[action]) return say(`unanswered.${action}`, 'info');
        return {
            tone: 'error',
            messages: [
                t(`${ROOT}.outcome.notDone`, { status: t(`${ROOT}.statuses.${detail.status}`) })
            ]
        };
    }
    return { tone: 'error', messages: [describeConversionError({ error, t })] };
}

/** What to tell once an action was asked for. */
export function describeActionResult({
    result,
    t
}: {
    readonly result: ActionResult;
    readonly t: AdminTranslate;
}): ActionNotice {
    const { kind, action, error, detail } = result;
    if (kind === 'changed') {
        // Somebody else already did it: there is nothing to try again.
        if (detail?.status === LEAVES[action]) {
            const key = action === 'apply' ? 'alreadyApplied' : 'alreadySent';
            return { tone: 'info', messages: [t(`${ROOT}.outcome.${key}`)] };
        }
        return { tone: 'error', messages: [t(`${ROOT}.outcome.changed`)] };
    }
    if (kind === 'unread') {
        const key = error instanceof UnitWriteError ? 'errors.offline' : 'outcome.unchecked';
        return { tone: 'error', messages: [t(`${ROOT}.${key}`)] };
    }
    const notice: ActionNotice =
        kind === 'done'
            ? { tone: 'info', messages: [t(`${ROOT}.outcome.done.${action}`)] }
            : describeFailure({ result, t });
    return isUnresolved(result)
        ? { tone: 'error', messages: [...notice.messages, t(`${ROOT}.outcome.unread`)] }
        : notice;
}
