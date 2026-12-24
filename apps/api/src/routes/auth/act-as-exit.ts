import { AccountAccessExitResultSchema } from '@repo/schemas';
import { declareActAs } from '../../middlewares/act-as-class';
import { exitAccount } from '../../services/account-access/account-access';
import { createSimpleRoute } from '../../utils/route-factory';

/**
 * `POST /api/v1/public/auth/act-as/exit` — leaves the customer's account an operator is in
 * and restores the operator's own session (HOS-354 §6.3).
 *
 * It is public because it must also work once the stay expired or was revoked, when the
 * request is a guest's. What authorizes it is the signed cookie with the operator's own
 * session; without it the only effect is dropping the customer's cookies.
 */
export const authActAsExitRoute = createSimpleRoute({
    method: 'post',
    path: '/act-as/exit',
    summary: 'Leave the account entered on behalf of a customer',
    description: 'Closes the stay and restores the operator own session when it is still alive.',
    tags: ['Auth'],
    options: { middlewares: [declareActAs('ALLOW')], skipAuth: true },
    responseSchema: AccountAccessExitResultSchema,
    handler: async (c) => {
        c.header('Cache-Control', 'private, no-store');
        return exitAccount({ c });
    }
});
