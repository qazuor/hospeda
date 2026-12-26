/**
 * Tells the code frames of a database error from the ones made of its message
 * (HOS-3615).
 *
 * `error.stack` starts with the message, and the SDK's parser accepts any line
 * containing `at <something>`: a parameter such as `call me at a@b.com` becomes
 * a frame named after the email, and a real frame without a file can inherit
 * that name. Recognising such frames afterwards means guessing, so the stack is
 * parsed again with the message cut off, and only frames found there are kept.
 *
 * @module lib/sentry-db-error-frames
 */

import { defaultStackParser, type StackFrame } from '@sentry/node';

/** What precedes the message in a stack: the error name, maybe with a code. */
const STACK_HEADER_PATTERN = /^[\w$.]+(?: \[\w+\])?: $/;

/** A stack line written by V8. */
const STACK_LINE_PATTERN = /^ {4}at /;

/** A Node internal, or a JavaScript/TypeScript file, absolute or relative. */
const CODE_FILE_PATTERN = /^(?:node:[\w/.-]+|(?:file:\/\/)?[^\s?]+\.[cm]?[jt]sx?)$/;

/** The name the SDK gives to a function it could not read. */
const UNKNOWN_FUNCTION = '?';

const frameKey = ({ filename, function: name, lineno, colno }: StackFrame): string =>
    JSON.stringify([filename, name, lineno, colno]);

/**
 * Cuts the `Name: message` header off a stack, by the length of the message.
 *
 * @returns The stack lines alone, or `undefined` when the stack does not have
 *   exactly that shape (the message was rewritten, or something was appended).
 */
const cutMessage = (error: Error): string | undefined => {
    const { message, stack } = error;
    if (typeof stack !== 'string' || typeof message !== 'string' || message.length === 0) {
        return undefined;
    }
    const start = stack.indexOf(message);
    if (start === -1 || !STACK_HEADER_PATTERN.test(stack.slice(0, start))) {
        return undefined;
    }
    const rest = stack.slice(start + message.length);
    const lines = rest.split('\n').slice(1);
    const isStackOnly = /^(?:\n|$)/.test(rest) && lines.every((l) => STACK_LINE_PATTERN.test(l));
    return isStackOnly ? lines.join('\n') : undefined;
};

/** Decodes a URL-encoded text the way the SDK's line parser may have done. */
const safeDecode = (text: string): string => {
    try {
        return decodeURIComponent(text);
    } catch {
        return text;
    }
};

/** Input of {@link createCodeFrameFilter}. */
export interface CodeFrameFilterInput {
    /** Every error the event was built from, when available. */
    readonly errors: readonly Error[];
    /** The original messages of the event. */
    readonly messages: readonly string[];
}

/**
 * Builds the predicate that keeps the code frames of a database error event.
 *
 * A frame survives when parsing a stack WITHOUT its message yields it too. If
 * some stack cannot be separated from its message, or there is no original
 * error, a frame can also survive on its own merits: it has a line number, its
 * file is a code file, and neither its file nor its function is in a message.
 *
 * @param input - The original errors and messages.
 * @returns The predicate for `Array.filter`.
 */
export const createCodeFrameFilter = ({
    errors,
    messages
}: CodeFrameFilterInput): ((frame: StackFrame) => boolean) => {
    const codeFrames = new Set<string>();
    const texts = [...messages];
    let isEveryStackSeparated = errors.length > 0;

    for (const error of errors) {
        const stackLines = cutMessage(error);
        if (stackLines === undefined) {
            isEveryStackSeparated = false;
            // An old message may only survive here: whatever V8 did not write.
            const { stack } = error;
            if (typeof stack === 'string') {
                texts.push(...stack.split('\n').filter((line) => !STACK_LINE_PATTERN.test(line)));
            }
            continue;
        }
        for (const frame of defaultStackParser(stackLines)) {
            codeFrames.add(frameKey(frame));
        }
    }

    const knownTexts = [...texts, ...texts.map(safeDecode)];
    const isInText = (value: string): boolean => knownTexts.some((text) => text.includes(value));

    return (frame) => {
        if (codeFrames.has(frameKey(frame))) {
            return true;
        }
        if (isEveryStackSeparated) {
            return false;
        }
        const { filename, function: name, lineno } = frame;
        return (
            typeof lineno === 'number' &&
            filename !== undefined &&
            CODE_FILE_PATTERN.test(filename) &&
            !isInText(filename) &&
            (!name || name === UNKNOWN_FUNCTION || !isInText(name))
        );
    };
};
