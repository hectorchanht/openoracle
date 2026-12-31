// POST /mcp : thin Pages Functions wrapper; the logic is functions/_mcp.js.
// The limiter runs first: 60 requests per minute per client IP, counted together with /api/*.
import RL from './_ratelimit.js';
import { handleMcp } from './_mcp.js';
export const onRequest = [RL.middleware(), ({ request, env }) => handleMcp(request, { version: env.CF_PAGES_COMMIT_SHA })];
