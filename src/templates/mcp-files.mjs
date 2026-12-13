/**
 * Generates the client's non-custodial stdio JSON-RPC 2.0 MCP server and executable wrapper.
 *
 * @param {object} spec
 * @returns {Record<string, string>}
 */
export function buildMcpFiles(spec) {
  const prefix = spec.slug.replace(/-/g, '_');

  const mcpServerFile = `import readline from 'node:readline';
import { CLIENT_CONFIG, ENDPOINTS, findEndpoint } from './catalog.mjs';
import { ENABLED_CHAINS, buildAcceptsForEndpoint } from './chains.mjs';

const TOOL_CATALOG = '${prefix}_catalog';
const TOOL_QUOTE = '${prefix}_quote';
const TOOL_HEALTH = '${prefix}_health';
const TOOL_PRICING = '${prefix}_pricing';

const TOOLS = [
  {
    name: TOOL_CATALOG,
    description: 'List all live ' + CLIENT_CONFIG.brandName + ' x402 API endpoints, methods, and exact USDC prices.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Optional category filter' },
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_QUOTE,
    description: 'Quote non-custodial x402 payment requirements across all enabled chains for an endpoint without spending funds.',
    inputSchema: {
      type: 'object',
      properties: {
        endpointId: { type: 'string', description: 'Endpoint ID from catalog' },
        path: { type: 'string', description: 'Endpoint path if endpointId is omitted' },
        method: { type: 'string', enum: ['GET', 'POST'], default: 'POST' },
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_HEALTH,
    description: 'Check live operational health status for ' + CLIENT_CONFIG.domain + '.',
    inputSchema: {
      type: 'object',
      properties: {
        baseUrl: { type: 'string', description: 'Override base URL (defaults to https://' + CLIENT_CONFIG.domain + ')' },
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_PRICING,
    description: 'Return commercial deployment tier and per-call unit economics for ' + CLIENT_CONFIG.brandName + '.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

export async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') {
    return null;
  }
  const { id, method, params = {} } = msg;

  // Notifications have no id and expect no reply
  if (id === undefined || id === null) {
    return null;
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: {
          name: CLIENT_CONFIG.slug + '-mcp',
          version: '1.0.0',
        },
      },
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === 'tools/call') {
    const toolName = params.name;
    const args = params.arguments || {};

    if (toolName === TOOL_CATALOG) {
      const filtered = args.category
        ? ENDPOINTS.filter((ep) => ep.category === args.category)
        : ENDPOINTS;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  brandName: CLIENT_CONFIG.brandName,
                  domain: CLIENT_CONFIG.domain,
                  chains: Object.keys(ENABLED_CHAINS),
                  endpoints: filtered,
                },
                null,
                2
              ),
            },
          ],
        },
      };
    }

    if (toolName === TOOL_QUOTE) {
      let endpoint = null;
      if (args.endpointId) {
        endpoint = ENDPOINTS.find((ep) => ep.id === args.endpointId) || null;
      } else if (args.path) {
        endpoint = findEndpoint(args.method || 'POST', args.path);
      }
      if (!endpoint) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Endpoint not found in catalog' }],
          },
        };
      }
      const resourceUrl = 'https://' + CLIENT_CONFIG.domain + endpoint.path;
      const accepts = buildAcceptsForEndpoint(endpoint, resourceUrl);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  endpointId: endpoint.id,
                  method: endpoint.method,
                  resourceUrl,
                  priceUsdc: endpoint.priceUsdc,
                  priceAtomic: endpoint.priceAtomicString,
                  accepts,
                },
                null,
                2
              ),
            },
          ],
        },
      };
    }

    if (toolName === TOOL_HEALTH) {
      const target = (args.baseUrl || 'https://' + CLIENT_CONFIG.domain).replace(/\\/$/, '') + '/health';
      try {
        const res = await fetch(target, { signal: AbortSignal.timeout(8000) });
        const text = await res.text();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ status: res.status, url: target, body: text }, null, 2) }],
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Health check failed: ' + err.message }],
          },
        };
      }
    }

    if (toolName === TOOL_PRICING) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(CLIENT_CONFIG.pricingSummary, null, 2) }],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: 'Unknown tool: ' + toolName },
    };
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: 'Method not found: ' + method },
  };
}

export function startStdioMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    try {
      const msg = JSON.parse(trimmed);
      const reply = await handleJsonRpcMessage(msg);
      if (reply) {
        process.stdout.write(JSON.stringify(reply) + '\\n');
      }
    } catch (err) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: ' + err.message },
        }) + '\\n'
      );
    }
  });
}
`;

  const binFile = `#!/usr/bin/env node
import { startStdioMcpServer } from '../src/mcp-server.mjs';

startStdioMcpServer();
`;

  return {
    'src/mcp-server.mjs': mcpServerFile,
    [`bin/${spec.slug}-mcp.mjs`]: binFile,
  };
}
