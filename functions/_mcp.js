/* MCP for the Oracle: POST /mcp, Streamable HTTP, stateless, one JSON answer per request.
 * Protocol only. The tools return the bodies of answer() and prepareCorrection() in _oracle.js, so they
 * give what /api/value, /api/values and /api/correction give, and each call is logged the same way.
 * Two eras on one endpoint (MCP specification 2026-07-28, "Versioning"):
 *   - 2026-07-28: no handshake; each request names its version in _meta and repeats it in the headers.
 *   - 2025-11-25 and 2025-06-18: `initialize` first. No session is made, so nothing is kept between calls.
 * Older revisions are not offered: 2025-03-26 obliges a server to take batches, which would let one counted
 * request make many logged answers.
 * Origin is not restricted, on purpose: the endpoint is public, read-only and has no login to steal.
 */
import { answer, prepareCorrection, FORMAT, CORRECTION_FORMAT } from './_oracle.js';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18'];
const META = 'io.modelcontextprotocol/';
const SERVER = { name: 'openoracle', title: 'OpenOracle', version: '1.3.0', websiteUrl: 'https://openoracle.dawnstudio.app/' };
const CACHE = { ttlMs: 300000, cacheScope: 'public' };
const CAPABILITIES = { tools: {} };
const INSTRUCTIONS = 'Verified physical constants, units and mathematics, facts from Dawn canon, and what the Dawn product registry says of each Dawn product, each with its label and source. Call get_value before you state one from memory. '
  + 'Read `state` first: only "found" carries a value. On "ambiguous", ask again with a candidate id. On "refused" or "none", say so and do not fill in a value. Keep the `attribution` line when you show a value. '
  + 'If the user has a source that shows a value is wrong, call prepare_correction and give the user its `send` link: nothing is sent until a person files it there.';

const text = (description, maxLength = 200) => ({ type: 'string', maxLength, description });
const output = (states, format = FORMAT) => ({
  type: 'object', required: ['format', 'state', ...(format === FORMAT ? ['attribution'] : []), 'fill'],
  properties: {
    format: { const: format }, state: { enum: states }, attribution: { type: 'string' },
    fill: { type: 'object', required: ['id', 'at', 'logged'], properties: { id: { type: 'string' }, at: { type: 'string' }, logged: { type: 'boolean' } } },
  },
});
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const TOOLS = [
  {
    name: 'get_value', title: 'Get one verified value', annotations,
    description: 'One physical constant, unit or mathematical constant, one fact from Dawn canon by its OpenVehicle id, or one Dawn product (name, description, status, address) by its registry id, with its label (grade, basis, date checked) and source. Send either id or q. '
      + 'It never guesses: an inexact name returns candidates without values, and a quantity no primary source settles is refused with the reason.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      id: text('Exact id: a constant, for example "c" (list_values gives every one); a fact, for example "dawn.canon.premise" (every one: https://openvehicle.dawnstudio.app/refs.json); or a product, "product." and its slug, for example "product.openoracle" (every slug: https://dawnstudio.app/products.json).'),
      q: text('A constant by its exact symbol (case-sensitive: "G" is not "g") or full name, English or Chinese. Facts and products answer to id only.'),
    } },
    outputSchema: output(['found', 'ambiguous', 'refused', 'none', 'bad-request', 'unreachable']),
  },
  {
    name: 'list_values', title: 'List every constant', annotations,
    description: 'Every constant the Oracle holds, each with its label and source, and every quantity it refuses with the reason. Facts and products are not listed here.',
    inputSchema: { type: 'object', additionalProperties: false },
    outputSchema: output(['list', 'unreachable']),
  },
  {
    name: 'prepare_correction', title: 'Prepare a correction', annotations,
    description: 'Writes a report for the owner of one value that looks wrong. It sends nothing and changes nothing: on "ready", give the user the `send` link. They read the report and file it on GitHub under their own account, where it is public. Do not say it was sent.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['id', 'claim', 'source'], properties: {
      id: text('Exact id of the value, as in get_value.'),
      claim: text('What is wrong and what is right, in the words of the user.', 1000),
      source: { type: 'string', description: 'Web link, http or https, that shows the claim is right.' },
      fill: text('Optional: the fill.id of the answer that is wrong.'),
    } },
    outputSchema: output(['ready', 'none', 'bad-request', 'unreachable'], CORRECTION_FORMAT),
  },
];
const CALL = {
  get_value: (args, by) => answer('value', args, by),
  list_values: (args, by) => answer('values', args, by),
  prepare_correction: prepareCorrection,
};

const CORS = {
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'x-openoracle-version, retry-after',
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fault = (status, code, message, data) => ({ status, error: { code, message, ...(data && { data }) } });

/** A header value as text; MCP sends non-ASCII names as =?base64?…?=. Null when it cannot be read. */
function headerText(value) {
  const b64 = /^=\?base64\?(.*)\?=$/.exec(value ?? '');
  if (!b64) return value;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(b64[1]), (c) => c.charCodeAt(0))); } catch { return null; }
}

/** What is wrong with a 2026-07-28 request, or null. */
function modernFault({ method, params }, headers) {
  const version = params._meta[META + 'protocolVersion'];
  const pairs = [['MCP-Protocol-Version', headers.get('mcp-protocol-version'), version], ['Mcp-Method', headers.get('mcp-method'), method],
    ...(method === 'tools/call' ? [['Mcp-Name', headerText(headers.get('mcp-name')), params.name]] : [])];
  for (const [name, sent, want] of pairs) if (sent !== want) return fault(400, -32020, `Header mismatch: ${name} is missing or does not match the body`);
  if (version !== MODERN) return unsupported(version);
  if (!isObject(params._meta[META + 'clientCapabilities'])) return fault(400, -32602, `Invalid params: _meta lacks ${META}clientCapabilities`);
  return null;
}
const unsupported = (requested) => fault(400, -32022, 'Unsupported protocol version', { supported: [MODERN, ...LEGACY], requested });

async function callTool({ name, arguments: args = {} }, fetchFn) {
  if (!Object.hasOwn(CALL, name ?? '')) return fault(200, -32602, `Unknown tool: ${name}`);
  if (!isObject(args)) return fault(200, -32602, 'Invalid params: arguments must be an object');
  const body = await CALL[name](args, { fetchFn, via: 'mcp' });
  // "refused", "none" and "ambiguous" are answers. Only a bad call or an unread source is an error.
  return { result: { content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body, isError: 'error' in body } };
}

/** One JSON-RPC message → { status, result | error }; no result and no error for a notification. */
async function dispatch(msg, headers, fetchFn) {
  const { method, params = {} } = msg;
  if (!isObject(params)) return fault(400, -32602, 'Invalid params: params must be an object');
  const sent = headers.get('mcp-protocol-version');
  const modern = isObject(params._meta) && params._meta[META + 'protocolVersion'] !== undefined;
  if (!('id' in msg)) return { status: 202 };
  if (modern) {
    const wrong = modernFault(msg, headers);
    if (wrong) return wrong;
  } else if (sent === MODERN) {
    return fault(400, -32602, `Invalid params: _meta lacks ${META}protocolVersion`);
  } else if (sent !== null && method !== 'initialize' && !LEGACY.includes(sent)) {
    return unsupported(sent);
  }

  const done = (result) => ({ status: 200, result: modern ? { resultType: 'complete', ...result, _meta: { [META + 'serverInfo']: SERVER } } : result });
  if (method === 'tools/list') return done({ tools: TOOLS, ...(modern && CACHE) });
  if (method === 'tools/call') {
    const called = await callTool(params, fetchFn);
    return called.result ? done(called.result) : called;
  }
  if (modern && method === 'server/discover') return done({ supportedVersions: [MODERN, ...LEGACY], capabilities: CAPABILITIES, instructions: INSTRUCTIONS, ...CACHE });
  if (!modern && method === 'initialize') return done({ protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities: CAPABILITIES, serverInfo: SERVER, instructions: INSTRUCTIONS });
  if (!modern && method === 'ping') return done({});
  return fault(modern ? 404 : 200, -32601, `Method not found: ${method}`);
}

/** Entry of functions/mcp.js. */
export async function handleMcp(request, { fetchFn, version = null } = {}) {
  const base = { ...CORS, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(version && { 'x-openoracle-version': version }) };
  const send = (status, body, more) => new Response(body && JSON.stringify({ jsonrpc: '2.0', ...body }), { status, headers: { ...base, ...(body && { 'content-type': 'application/json; charset=utf-8' }), ...more } });
  if (request.method === 'OPTIONS') return send(204, null);
  if (request.method !== 'POST') return send(405, { id: null, error: { code: -32000, message: 'POST one JSON-RPC message to /mcp. There is no event stream.' } }, { allow: 'POST, OPTIONS' });

  let msg;
  try { msg = JSON.parse(await request.text()); } catch { return send(400, { id: null, error: { code: -32700, message: 'Parse error' } }); }
  const idOk = !isObject(msg) || !('id' in msg) || typeof msg.id === 'string' || typeof msg.id === 'number';
  if (!isObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || !idOk)
    return send(400, { id: null, error: { code: -32600, message: 'Invalid Request: send one JSON-RPC 2.0 request or notification' } });
  const { status, ...body } = await dispatch(msg, request.headers, fetchFn);
  return send(status, body.result || body.error ? { id: msg.id, ...body } : null);
}
