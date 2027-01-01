// The live checks share one limit: 60 calls a minute per IP address, API and MCP together. Before a run of calls,
// wait for a fresh window unless `calls` still fit. The MCP ping that asks is counted, but not logged.
export async function room(base, calls) {
  const res = await fetch(base + '/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"ping"}', signal: AbortSignal.timeout(20000) });
  if (Number(res.headers.get('x-ratelimit-remaining')) >= calls) return;
  console.log('waiting a minute for the rate limit');
  await new Promise((r) => setTimeout(r, 61000));
}
