/**
 * HOS-4139 (AC-F2-1.4, AC-F2-1.5): of two operators deciding on the same review of an experience,
 * the second one gets a 409 instead of silently overwriting the first.
 */
import { VerticalEnum } from '@repo/schemas';
import { describeReviewModerateConflict } from '../listing/review-moderate-conflict.helpers';

describeReviewModerateConflict({ vertical: VerticalEnum.EXPERIENCE });
