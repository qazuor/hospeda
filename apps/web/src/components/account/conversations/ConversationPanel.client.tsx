/**
 * @file ConversationPanel.client.tsx
 * @description One conversation on the account kit, for BOTH inboxes
 * (HOS-2481 guest, HOS-2482 owner): the kit `ConversationThread` with the
 * viewer as a parameter, and the kit `Composer` when the conversation admits a
 * reply.
 *
 * Replying is optimistic and never reloads the page (HOS-2439): the message is
 * appended at once as `sending`, confirmed when the API answers, or marked
 * `failed` with a retry and the reason shown above the composer. The page
 * hands in the first page of messages it already read on the server.
 *
 * A thread without messages (an anonymous inquiry still awaiting email
 * verification, HOS-2568) shows the kit `EmptyState` instead of an empty
 * message list (HOS-2600); the first message sent replaces it.
 *
 * The thread AND the composer live in the same `Section` (HOS-2611): the
 * composer is the last thing inside the messages card, so it no longer sticks
 * to the viewport (a Section clips its overflow, which would keep a sticky
 * child from sticking).
 */

import { ChatIcon } from '@repo/icons';
import { type ReactNode, useRef, useState } from 'react';
import {
    Composer,
    ConversationThread,
    EmptyState,
    formatMessageTime,
    Section,
    TextLink,
    type ThreadMessage,
    type ThreadViewer
} from '@/components/account/ui';
import {
    type ConversationMessageItem,
    type InquiryDetails,
    ownerConversationsApi,
    protectedConversationsApi
} from '@/lib/api/endpoints-protected';
import type { ApiError, ApiResult } from '@/lib/api/types';
import { shouldShowOwnerReadReceipt } from '@/lib/guest-thread';
import { createT, type SupportedLocale } from '@/lib/i18n';
import styles from './ConversationPanel.module.css';
import { RequestedUnitsBlock } from './RequestedUnitsBlock';

/** Props of {@link ConversationPanel}. */
export interface ConversationPanelProps {
    /** Page locale. */
    readonly locale: SupportedLocale;
    /** Who is looking at the thread. */
    readonly viewer: ThreadViewer;
    /** The conversation id. */
    readonly conversationId: string;
    /** First page of messages, oldest first, as the page read them. */
    readonly initialMessages: readonly ConversationMessageItem[];
    /** Whether the composer is shown (open conversation, listing available). */
    readonly canReply: boolean;
    /** Link to the previous page of messages, when there is one. */
    readonly olderHref?: string;
    /** ISO instant the other party read the thread (guest view only). */
    readonly readAt?: string;
    /** What the inquiry asked for; shown above the thread only when it names units (HOS-55). */
    readonly inquiry?: InquiryDetails;
    /**
     * What stands where the composer would be when there is no reply: the
     * page's `ListingGoneNotice` or the closed notice (static Astro children).
     */
    readonly children?: ReactNode;
}

/** Tolerated client/server clock difference when matching a landed message. */
const LANDED_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Help anchor of each thread section. */
const THREAD_HELP_ID = {
    guest: 'section:messages.thread',
    owner: 'section:messages.owner-thread'
} as const;

/**
 * Translates a failed send into the reason shown above the composer.
 *
 * @param input - Options object.
 * @param input.error - The API error.
 * @param input.locale - App locale.
 * @returns The translated reason.
 */
export function sendErrorMessage({
    error,
    locale
}: {
    readonly error: ApiError;
    readonly locale: SupportedLocale;
}): string {
    const t = createT(locale);
    if (error.status === 429) return t('conversations.errors.rateLimitExceeded');
    if (error.reason === 'MESSAGE_CONTENT_BLOCKED')
        return t('conversations.errors.messageContentBlocked');
    if (error.reason === 'CONVERSATION_BLOCKED')
        return t('conversations.errors.conversationBlocked');
    if (error.status === 404) return t('conversations.errors.conversationNotFound');
    return t('conversations.errors.messageSendFailed');
}

/**
 * The thread and its composer, with optimistic sending.
 *
 * @param props - See {@link ConversationPanelProps}.
 * @returns The conversation island.
 */
export function ConversationPanel({
    locale,
    viewer,
    conversationId,
    initialMessages,
    canReply,
    olderHref,
    readAt,
    inquiry,
    children
}: ConversationPanelProps) {
    const t = createT(locale);
    const [messages, setMessages] = useState<readonly ThreadMessage[]>(initialMessages);
    // One reason per failed message, so a later success never clears another failure's.
    const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
    const [sentHere, setSentHere] = useState(false);
    const nextLocalId = useRef(0);

    const patch = (id: string, next: (message: ThreadMessage) => ThreadMessage) =>
        setMessages((current) => current.map((m) => (m.id === id ? next(m) : m)));

    const setErrorFor = ({ id, reason }: { readonly id: string; readonly reason?: string }) =>
        setErrors((current) => {
            const { [id]: _removed, ...rest } = current;
            return reason === undefined ? rest : { ...rest, [id]: reason };
        });

    /**
     * Re-reads the newest page and returns the server copy of a message that
     * already landed (a failed send can have reached the API before the
     * response was lost). `undefined` when it did not; `null` when the thread
     * could not be read, which blocks the resend rather than risk a duplicate.
     */
    const findLanded = async ({
        body,
        since
    }: {
        readonly body: string;
        readonly since: string;
    }): Promise<ConversationMessageItem | undefined | null> => {
        const thread =
            viewer === 'guest'
                ? await protectedConversationsApi.getThread({ id: conversationId, limit: 20 })
                : await ownerConversationsApi.getById({ id: conversationId, limit: 20 });
        if (!thread.ok) return null;
        const known = new Set(messages.map((m) => m.id));
        const floor = Date.parse(since) - LANDED_CLOCK_SKEW_MS;
        return thread.data.messages.find(
            (m) =>
                m.senderType === viewer &&
                m.body === body &&
                !known.has(m.id) &&
                Date.parse(m.createdAt) >= floor
        );
    };

    const settle = ({
        id,
        saved
    }: {
        readonly id: string;
        readonly saved: ConversationMessageItem | undefined;
    }) => {
        patch(id, (m) => ({
            id: typeof saved?.id === 'string' ? saved.id : m.id,
            body: m.body,
            senderType: viewer,
            createdAt: typeof saved?.createdAt === 'string' ? saved.createdAt : m.createdAt
        }));
        setErrorFor({ id });
    };

    const fail = ({ id, error }: { readonly id: string; readonly error: ApiError }) => {
        patch(id, (m) => ({ ...m, delivery: 'failed' }));
        setErrorFor({ id, reason: sendErrorMessage({ error, locale }) });
    };

    const deliver = async ({
        id,
        body,
        retryOf
    }: {
        readonly id: string;
        readonly body: string;
        /** Instant of the failed attempt; set on a retry, which must not duplicate. */
        readonly retryOf?: string;
    }) => {
        if (retryOf !== undefined) {
            const landed = await findLanded({ body, since: retryOf });
            if (landed === null) {
                fail({ id, error: { status: 0, message: 'thread unreadable' } });
                return;
            }
            if (landed !== undefined) {
                settle({ id, saved: landed });
                return;
            }
        }
        const result: ApiResult<ConversationMessageItem> =
            viewer === 'guest'
                ? await protectedConversationsApi.sendMessage({ id: conversationId, body })
                : await ownerConversationsApi.reply({ id: conversationId, message: body });
        if (result.ok) {
            settle({ id, saved: result.data });
            return;
        }
        fail({ id, error: result.error });
    };

    const handleSend = ({ body }: { readonly body: string }) => {
        nextLocalId.current += 1;
        const id = `local-${nextLocalId.current}`;
        setSentHere(true);
        setMessages((current) => [
            ...current,
            {
                id,
                body,
                senderType: viewer,
                createdAt: new Date().toISOString(),
                delivery: 'sending'
            }
        ]);
        void deliver({ id, body });
    };

    const handleRetry = ({ id }: { readonly id: string }) => {
        const message = messages.find((m) => m.id === id);
        if (!message) return;
        patch(id, (m) => ({ ...m, delivery: 'sending' }));
        setErrorFor({ id });
        void deliver({ id, body: message.body, retryOf: message.createdAt });
    };

    // The composer shows the reason of the newest message that is still failed.
    const error = [...messages]
        .reverse()
        .map((m) => errors[m.id])
        .find((reason) => reason !== undefined);

    // A read receipt describes the guest's newest message: once the viewer writes
    // again, or the host's reply is the newest message, it no longer applies.
    const showReadReceipt =
        readAt !== undefined &&
        !sentHere &&
        shouldShowOwnerReadReceipt({ messages, lastReadAtByOwner: readAt });

    return (
        <div className={styles.panel}>
            {inquiry && (
                <RequestedUnitsBlock
                    locale={locale}
                    inquiry={inquiry}
                    helpId={THREAD_HELP_ID[viewer]}
                />
            )}
            <Section
                title={t('conversations.thread.sectionTitle')}
                helpId={THREAD_HELP_ID[viewer]}
            >
                {messages.length === 0 ? (
                    <EmptyState
                        variant="compact"
                        icon={
                            <ChatIcon
                                size={28}
                                aria-hidden={true}
                            />
                        }
                        title={t('conversations.thread.empty.title')}
                        description={t('conversations.thread.empty.body')}
                    />
                ) : (
                    <ConversationThread
                        viewer={viewer}
                        messages={messages}
                        locale={locale}
                        onRetry={handleRetry}
                        before={
                            olderHref ? (
                                <p className={styles.older}>
                                    <TextLink href={olderHref}>
                                        {t('conversations.thread.older')}
                                    </TextLink>
                                </p>
                            ) : undefined
                        }
                        after={
                            showReadReceipt ? (
                                <p className={styles.receipt}>
                                    {t('conversations.thread.readByOwner')}{' '}
                                    <time dateTime={readAt}>
                                        {formatMessageTime({ iso: readAt, locale })}
                                    </time>
                                </p>
                            ) : undefined
                        }
                    />
                )}
                {children}
                {canReply && (
                    <Composer
                        className={styles.composer}
                        locale={locale}
                        onSend={handleSend}
                        placeholder={t('conversations.thread.replyPlaceholder')}
                        error={error}
                    />
                )}
            </Section>
        </div>
    );
}
