/**
 * Who is really behind a request made inside a customer's account (HOS-354 §6.3).
 *
 * @module types/act-as
 */
export interface ActAsContext {
    /** `account_access_session.id`. */
    readonly accessSessionId: string;
    /** The operator. */
    readonly operatorId: string;
    /** The customer whose account it is; equals `actor.id`. */
    readonly subjectId: string;
    /** When the access session ends, whatever the activity. */
    readonly expiresAt: Date;
    /** The customer has not claimed the account yet: it can only be prepared (§6.7). */
    readonly unclaimed: boolean;
}
