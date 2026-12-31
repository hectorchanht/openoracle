// 60 requests per minute per client IP on /api/*; the 61st answers 429 with Retry-After.
// Separate from ../_middleware.js, which is the shared Dawn Publish file and must stay unedited.
import RL from '../_ratelimit.js';
export const onRequest = RL.middleware();
