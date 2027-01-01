// GET /api/correction?id=&claim=&source= : thin Pages Functions wrapper; the logic is functions/_oracle.js.
import { handle } from '../_oracle.js';
export const onRequest = ({ request, env }) => handle('correction', request, { version: env.CF_PAGES_COMMIT_SHA });
