// GET /api/value?id= | ?q= : thin Pages Functions wrapper; the logic is functions/_oracle.js.
import { handle } from '../_oracle.js';
export const onRequest = ({ request, env }) => handle('value', request, { version: env.CF_PAGES_COMMIT_SHA });
