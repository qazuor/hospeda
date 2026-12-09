import { expect, it } from 'vitest';
import {
    NewsletterScheduleFrequencyEnum,
    NewsletterScheduleRunStatusEnum,
    NewsletterScheduleSendModeEnum,
    NewsletterScheduleStateEnum,
    NewsletterSoftCapPolicyEnum
} from '../../src/enums/index.js';

it.each([
    [NewsletterScheduleStateEnum, ['active', 'paused', 'ended']],
    [NewsletterScheduleFrequencyEnum, ['daily', 'weekly', 'monthly']],
    [NewsletterScheduleSendModeEnum, ['auto', 'approval', 'window']],
    [NewsletterSoftCapPolicyEnum, ['respect', 'ignore']],
    [
        NewsletterScheduleRunStatusEnum,
        [
            'claimed',
            'generated',
            'pending_review',
            'sent',
            'skipped_empty',
            'skipped_manual',
            'skipped_paused',
            'missed',
            'cancelled',
            'expired',
            'failed'
        ]
    ]
])('freezes the full persisted enum %j', (catalog, values) => {
    expect(Object.values(catalog)).toEqual(values);
});
