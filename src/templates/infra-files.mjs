import { renderPricingMarkdown } from '../pricing.mjs';

/**
 * Generates multi-cloud systemd, Docker, Cloudflare Failover Worker, Cloud LLM Worker,
 * CI workflow, package metadata, documentation, and self-contained verification tests.
 *
 * @param {object} spec Normalized client specification
 * @param {object} pricing Computed commercial pricing plan
 * @returns {Record<string, string>}
 */
export function buildInfraFiles(spec, pricing) {
  const pkgJson = JSON.stringify(
    {
      name: spec.slug,
      version: '1.0.0',
      description: `${spec.brandName} - Non-custodial multi-chain x402 API gateway operated by ${spec.operatorName}`,
      type: 'module',
      engines: { node: '>=22.0.0' },
      bin: {
        [`${spec.slug}-mcp`]: `./bin/${spec.slug}-mcp.mjs`,
      },
      scripts: {
        start: 'node src/server.mjs',
        mcp: `node bin/${spec.slug}-mcp.mjs`,
        guardian: 'node scripts/guardian.mjs',
        test: 'node --test test/generated.test.mjs deploy/cloudflare/failover-worker/worker.test.mjs',
      },
      author: spec.operatorName,
      license: 'MIT',
    },
    null,
    2
  );

  const envExample = `# ${spec.brandName} Runtime Configuration (Never commit real secrets)
PORT=${spec.deployment.port}
HOST=0.0.0.0

# Optional PEM-encoded Ed25519 private key for persistent receipt signing across restarts
# RECEIPT_ED25519_PRIVATE_KEY_PEM="-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----"

# Non-custodial x402 Facilitator override (defaults to canonical chain facilitator)
# FACILITATOR_URL=https://x402.org/facilitator

# Multi-region Guardian probe targets
PRIMARY_ORIGIN=${spec.deployment.primaryOrigin}
STANDBY_ORIGIN=${spec.deployment.standbyOrigin}

# Proxy / Cloud LLM upstream settings (if proxy or llm endpoints are enabled)
UPSTREAM_BASE_URL=${spec.deployment.upstreamBaseUrl}
CLOUD_LLM_URL=${spec.deployment.cloudLlmUrl}
CLOUD_LLM_AUTH_SECRET=
`;

  const gitignore = `node_modules/
.env
*.log
dist/
`;

  const systemdService = `[Unit]
Description=${spec.brandName} x402 API Rail
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${spec.slug}
WorkingDirectory=/opt/${spec.slug}
EnvironmentFile=/opt/${spec.slug}/.env
ExecStart=/opt/node22/bin/node /opt/${spec.slug}/src/server.mjs
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/opt/${spec.slug}

[Install]
WantedBy=multi-user.target
`;

  const guardianService = `[Unit]
Description=${spec.brandName} Multi-Cloud Guardian Probe
After=network-online.target

[Service]
Type=oneshot
User=${spec.slug}
WorkingDirectory=/opt/${spec.slug}
EnvironmentFile=-/opt/${spec.slug}/.env
ExecStart=/opt/node22/bin/node /opt/${spec.slug}/scripts/guardian.mjs
`;

  const dockerfile = `FROM node:22-alpine
WORKDIR /app
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
COPY package.json ./
COPY src ./src
COPY bin ./bin
COPY scripts ./scripts
COPY pricing.json ./
USER appuser
EXPOSE ${spec.deployment.port}
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:${spec.deployment.port}/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "src/server.mjs"]
`;

  const dockerCompose = `services:
  ${spec.slug}:
    build:
      context: ../..
      dockerfile: deploy/docker/Dockerfile
    ports:
      - "${spec.deployment.port}:${spec.deployment.port}"
    env_file:
      - ../../.env
    restart: unless-stopped
`;

  const failoverWrangler = JSON.stringify(
    {
      $schema: 'node_modules/wrangler/config-schema.json',
      name: `${spec.slug}-edge-failover`,
      main: 'worker.js',
      compatibility_date: '2025-12-01',
      vars: {
        PRIMARY_ORIGIN: spec.deployment.primaryOrigin,
        STANDBY_ORIGIN: spec.deployment.standbyOrigin,
        PRIMARY_REGION: spec.deployment.primaryRegion,
        STANDBY_REGION: spec.deployment.standbyRegion,
      },
    },
    null,
    2
  );

  const failoverWorkerJs = `/**
 * Cloudflare Multi-Cloud Edge Cache & Active-Active Failover Worker.
 *
 * CRITICAL SAFETY INVARIANTS:
 * 1. Safe discovery GETs are cached for 60s at the edge and fail over cleanly Primary -> Standby.
 * 2. Paid calls (carrying payment-signature / x-payment) or non-idempotent methods (POST/PUT/DELETE)
 *    MUST NEVER be replayed onto Standby after Primary has been attempted, preventing double-charges.
 */

const CACHEABLE_DISCOVERY_PATHS = new Set([
  '/.well-known/x402',
  '/.well-known/x402-incentiv',
  '/.well-known/agent-card.json',
  '/.well-known/agent-registration.json',
  '/health',
  '/catalog',
  '/openapi.json',
  '/llms.txt',
  '/status.json',
  '/pricing.json',
]);

function isPaymentOrWriteRequest(request) {
  const method = (request.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return true;
  }
  return Boolean(request.headers.get('payment-signature') || request.headers.get('x-payment'));
}

function buildUpstreamRequest(origin, originalUrl, request) {
  const target = new URL(originalUrl.pathname + originalUrl.search, origin);
  const method = (request.method || 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD' && request.body !== null;
  return new Request(target.toString(), {
    method,
    headers: request.headers,
    ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
  });
}

export async function handleRequest(request, env, ctx, deps = {}) {
  const fetchImpl = deps.fetch || fetch;
  const cache = deps.cache ?? (typeof caches !== 'undefined' ? caches.default : null);
  const url = new URL(request.url);
  const primaryOrigin = env.PRIMARY_ORIGIN || '${spec.deployment.primaryOrigin}';
  const standbyOrigin = env.STANDBY_ORIGIN || '${spec.deployment.standbyOrigin}';
  const primaryRegion = env.PRIMARY_REGION || '${spec.deployment.primaryRegion}';
  const standbyRegion = env.STANDBY_REGION || '${spec.deployment.standbyRegion}';

  const noReplay = isPaymentOrWriteRequest(request);
  const isCacheableDiscovery = !noReplay && request.method === 'GET' && CACHEABLE_DISCOVERY_PATHS.has(url.pathname);

  if (isCacheableDiscovery && cache) {
    const cached = await cache.match(request);
    if (cached) {
      const hit = new Response(cached.body, cached);
      hit.headers.set('x-edge-cache', 'HIT');
      return hit;
    }
  }

  // Never auto-replay payment-bearing requests or state-mutating POST/PUT/DELETE requests
  if (noReplay) {
    const upstreamReq = buildUpstreamRequest(primaryOrigin, url, request);
    try {
      const res = await fetchImpl(upstreamReq);
      const out = new Response(res.body, res);
      out.headers.set('x-rail-served-by', primaryRegion);
      out.headers.set('x-failover-policy', 'no-replay-strict');
      return out;
    } catch {
      return new Response(
        JSON.stringify({
          error: 'primary_origin_unreachable',
          charged: 'unknown',
          message: 'Non-replay guard blocked automatic standby retry on payment or write request.',
        }),
        {
          status: 502,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-failover-blocked': 'non-replay-payment-guard',
          },
        }
      );
    }
  }

  // Safe read-only GET: try Primary, fail over to Standby on network error or 5xx
  let servedBy = primaryRegion;
  let upstreamRes;
  let primaryFailed = false;

  try {
    upstreamRes = await fetchImpl(buildUpstreamRequest(primaryOrigin, url, request));
    if (upstreamRes.status >= 500) {
      primaryFailed = true;
    }
  } catch {
    primaryFailed = true;
  }

  if (primaryFailed && standbyOrigin) {
    try {
      upstreamRes = await fetchImpl(buildUpstreamRequest(standbyOrigin, url, request));
      servedBy = standbyRegion;
    } catch {
      return new Response(
        JSON.stringify({ error: 'all_origins_unavailable' }),
        { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } }
      );
    }
  }

  const response = new Response(upstreamRes.body, upstreamRes);
  response.headers.set('x-rail-served-by', servedBy);
  response.headers.set('x-edge-cache', 'MISS');

  if (isCacheableDiscovery && response.status === 200) {
    response.headers.set('cache-control', 'public, max-age=60');
    if (cache && ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(cache.put(request, response.clone()));
    }
  }

  return response;
}

export default {
  fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
`;

  const failoverWorkerTest = `import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './worker.js';

const baseEnv = {
  PRIMARY_ORIGIN: 'https://primary.example.com',
  STANDBY_ORIGIN: 'https://standby.example.com',
  PRIMARY_REGION: 'oci-iad',
  STANDBY_REGION: 'aws-eu-west-1',
};

test('discovery GET fails over to standby on primary 502 and caches 200 response', async () => {
  const calls = [];
  const stored = [];
  const mockCache = {
    async match() {
      return null;
    },
    async put(req, res) {
      stored.push({ url: req.url, status: res.status });
    },
  };
  const mockFetch = async (req) => {
    calls.push(req.url);
    if (req.url.startsWith(baseEnv.PRIMARY_ORIGIN)) {
      return new Response('bad gateway', { status: 502 });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const ctx = {
    waitUntil(p) {
      return p;
    },
  };

  const res = await handleRequest(
    new Request('https://client.example.com/.well-known/x402'),
    baseEnv,
    ctx,
    { fetch: mockFetch, cache: mockCache }
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-rail-served-by'), 'aws-eu-west-1');
  assert.equal(calls.length, 2);
  assert.equal(stored.length, 1);
});

test('POST with payment-signature never replays onto standby on primary failure', async () => {
  const calls = [];
  const mockFetch = async (req) => {
    calls.push(req.url);
    throw new Error('ECONNRESET');
  };

  const res = await handleRequest(
    new Request('https://client.example.com/api/execute', {
      method: 'POST',
      headers: { 'payment-signature': 'signed-proof-xyz' },
      body: JSON.stringify({ prompt: 'test' }),
    }),
    baseEnv,
    {},
    { fetch: mockFetch, cache: null }
  );

  assert.equal(res.status, 502);
  assert.equal(res.headers.get('x-failover-blocked'), 'non-replay-payment-guard');
  assert.equal(calls.length, 1);
  const body = await res.json();
  assert.equal(body.charged, 'unknown');
});

test('POST with payment-signature forwards cleanly to primary with no-replay-strict policy', async () => {
  const calls = [];
  const mockFetch = async (req) => {
    calls.push(req.url);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const res = await handleRequest(
    new Request('https://client.example.com/api/execute', {
      method: 'POST',
      headers: { 'payment-signature': 'signed-proof-xyz' },
      body: JSON.stringify({ prompt: 'test' }),
    }),
    baseEnv,
    {},
    { fetch: mockFetch, cache: null }
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-failover-policy'), 'no-replay-strict');
  assert.equal(res.headers.get('x-rail-served-by'), 'oci-iad');
  assert.equal(calls.length, 1);
});
`;

  const cloudLlmWrangler = JSON.stringify(
    {
      $schema: 'node_modules/wrangler/config-schema.json',
      name: `${spec.slug}-cloud-llm`,
      main: 'worker.js',
      compatibility_date: '2025-12-01',
      ai: { binding: 'AI' },
    },
    null,
    2
  );

  const cloudLlmWorkerJs = `/**
 * Cloudflare Workers AI OpenAI-compatible inference adapter with constant-time bearer verification.
 */

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < bufA.length; i += 1) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, backend: 'cloudflare-workers-ai' });
    }

    const secret = env.AUTH_SECRET || '';
    const auth = request.headers.get('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!secret || !timingSafeEqualStr(token, secret)) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }

    if (request.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = await request.json();
      const model = body.model || '@cf/qwen/qwen2.5-7b-instruct-awq';
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const result = await env.AI.run(model, {
        messages,
        max_tokens: Number.isInteger(body.max_tokens) ? body.max_tokens : 256,
      });
      return Response.json({
        id: 'chatcmpl-' + crypto.randomUUID(),
        object: 'chat.completion',
        model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: result.response || '' },
            finish_reason: 'stop',
          },
        ],
        provider: 'cloudflare-workers-ai',
      });
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  },
};
`;

  const ciYaml = `name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  verify:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node-version: [22, 24]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node-version }}
      - run: npm test
`;

  const pricingJson = JSON.stringify(pricing, null, 2);
  const pricingMd = renderPricingMarkdown(spec, pricing);

  const readmeMd = `# ${spec.brandName}

Non-custodial multi-chain x402 v2 API infrastructure generated by **unykorn-x402-factory** for **${spec.operatorName}**.

## Enabled Settlement Rails

| Chain | Network | PayTo Address |
| --- | --- | --- |
${Object.entries(spec.chains)
  .map(([id, cfg]) => `| ${id} | ${id === 'incentiv' ? 'eip155:24101' : id === 'base' ? 'eip155:8453' : id === 'polygon' ? 'eip155:137' : id === 'solana' ? 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' : 'stellar:pubnet'} | \`${cfg.payTo}\` |`)
  .join('\n')}

## Quick Start

\`\`\`bash
node src/server.mjs
\`\`\`

Run the full verification suite:

\`\`\`bash
npm test
\`\`\`

Start the non-custodial stdio MCP server:

\`\`\`bash
node bin/${spec.slug}-mcp.mjs
\`\`\`

See [DEPLOYMENT-AND-PRICING.md](./docs/DEPLOYMENT-AND-PRICING.md) for tier breakdown, integer unit economics, and multi-cloud deployment steps.
`;

  const generatedTest = `import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createApp } from '../src/server.mjs';
import { ENDPOINTS, CLIENT_CONFIG } from '../src/catalog.mjs';
import { ENABLED_CHAINS } from '../src/chains.mjs';
import { formatAtomicToUsdc } from '../src/math.mjs';

const EMOJI_RE = /[\\u{1F300}-\\u{1FAFF}]/u;

async function startTestServer(options = {}) {
  const { server, ledger } = createApp(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: 'http://127.0.0.1:' + addr.port,
    server,
    ledger,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('discovery endpoints and zero-emoji institutional status page', async () => {
  const app = await startTestServer();
  try {
    const healthRes = await fetch(app.baseUrl + '/health');
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.endpoints, ENDPOINTS.length);

    const statusRes = await fetch(app.baseUrl + '/status');
    assert.equal(statusRes.status, 200);
    const html = await statusRes.text();
    assert.equal(EMOJI_RE.test(html), false, 'Institutional /status UI must contain zero emojis');
    assert.ok(html.includes(CLIENT_CONFIG.brandName));

    const wk = await fetch(app.baseUrl + '/.well-known/x402');
    assert.equal(wk.status, 200);
    const wkJson = await wk.json();
    assert.equal(wkJson.nonCustodial, true);
    assert.equal(wkJson.networks.length, Object.keys(ENABLED_CHAINS).length);

    const a2a = await fetch(app.baseUrl + '/.well-known/agent-card.json');
    assert.equal(a2a.status, 200);

    const reg = await fetch(app.baseUrl + '/.well-known/agent-registration.json');
    assert.equal(reg.status, 200);

    const oapi = await fetch(app.baseUrl + '/openapi.json');
    assert.equal(oapi.status, 200);

    const llms = await fetch(app.baseUrl + '/llms.txt');
    assert.equal(llms.status, 200);

    const pricing = await fetch(app.baseUrl + '/pricing.json');
    assert.equal(pricing.status, 200);
  } finally {
    await app.close();
  }
});

test('paid endpoint enforces 402 multi-chain challenge, receipt signing, and replay protection', async () => {
  const deterministicEp = ENDPOINTS.find((ep) => ep.mode === 'deterministic') || ENDPOINTS[0];
  const app = await startTestServer({
    verifyPayment: async ({ selectedAccept }) => ({
      verified: true,
      network: selectedAccept.network,
      scheme: selectedAccept.scheme,
      txHash: '0x' + crypto.randomBytes(32).toString('hex'),
      payer: '0x1111111111111111111111111111111111111111',
      payTo: selectedAccept.payTo,
      amountAtomic: selectedAccept.maxAmountRequired,
    }),
  });

  try {
    // 1. Unauthenticated call -> 402 with every configured chain
    const challengeRes = await fetch(app.baseUrl + deterministicEp.path, {
      method: deterministicEp.method,
      ...(deterministicEp.method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
    });
    assert.equal(challengeRes.status, 402);
    const headerB64 = challengeRes.headers.get('payment-required');
    assert.ok(headerB64);
    const challenge = await challengeRes.json();
    assert.equal(challenge.x402Version, 2);

    for (const [chainId, chain] of Object.entries(ENABLED_CHAINS)) {
      const match = challenge.accepts.find((a) => a.network === chain.network);
      assert.ok(match, 'Expected accept entry for ' + chainId);
      assert.equal(match.payTo, chain.payTo);
      if (chainId === 'stellar') {
        assert.equal(
          BigInt(match.maxAmountRequired),
          BigInt(deterministicEp.priceAtomicString) * 10n
        );
      } else {
        assert.equal(match.maxAmountRequired, deterministicEp.priceAtomicString);
        assert.equal(match.amountUsdc, formatAtomicToUsdc(BigInt(deterministicEp.priceAtomicString)));
      }
      if (chainId === 'incentiv' && chain.userOpEnabled) {
        const userOpAccept = challenge.accepts.find(
          (a) => a.network === chain.network && a.scheme === 'incentiv-userop'
        );
        assert.ok(userOpAccept, 'Expected incentiv-userop accept option');
      }
    }

    // 2. Paid call -> 200 with Ed25519 signed receipt
    const proofToken = Buffer.from(
      JSON.stringify({
        network: Object.values(ENABLED_CHAINS)[0].network,
        scheme: Object.values(ENABLED_CHAINS)[0].schemes[0],
        nonce: 'unique-nonce-001',
      })
    ).toString('base64');

    const paidRes = await fetch(app.baseUrl + deterministicEp.path, {
      method: deterministicEp.method,
      headers: {
        'content-type': 'application/json',
        'payment-signature': proofToken,
      },
      ...(deterministicEp.method === 'POST' ? { body: JSON.stringify({ sample: true }) } : {}),
    });
    assert.equal(paidRes.status, 200);
    const paidJson = await paidRes.json();
    assert.equal(paidJson.ok, true);
    assert.ok(paidJson.receipt.signature);

    // 3. Verify signature via /receipts/verify
    const verifyRes = await fetch(app.baseUrl + '/receipts/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ receipt: paidJson.receipt }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.valid, true);

    // 4. Replay of same payment proof -> 409
    const replayRes = await fetch(app.baseUrl + deterministicEp.path, {
      method: deterministicEp.method,
      headers: {
        'content-type': 'application/json',
        'payment-signature': proofToken,
      },
      ...(deterministicEp.method === 'POST' ? { body: JSON.stringify({ sample: true }) } : {}),
    });
    assert.equal(replayRes.status, 409);
  } finally {
    await app.close();
  }
});

test('stdio MCP server answers initialize, tools/list, and non-custodial quote', async () => {
  const child = spawn(process.execPath, ['bin/' + CLIENT_CONFIG.slug + '-mcp.mjs'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const responses = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split('\\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim()) {
        responses.push(JSON.parse(line));
      }
    }
  });

  const prefix = CLIENT_CONFIG.slug.replace(/-/g, '_');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\\n');
  child.stdin.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: prefix + '_quote', arguments: { endpointId: ENDPOINTS[0].id } },
    }) + '\\n'
  );
  child.stdin.end();

  await new Promise((resolve, reject) => {
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error('MCP exited with code ' + code));
    });
  });

  assert.equal(responses.length, 3);
  assert.equal(responses[0].result.serverInfo.name, CLIENT_CONFIG.slug + '-mcp');
  assert.equal(responses[1].result.tools.length, 4);
  const quoteText = responses[2].result.content[0].text;
  const quote = JSON.parse(quoteText);
  assert.equal(quote.endpointId, ENDPOINTS[0].id);
  assert.ok(Array.isArray(quote.accepts) && quote.accepts.length > 0);
});
`;

  const files = {
    'package.json': pkgJson,
    '.env.example': envExample,
    '.gitignore': gitignore,
    'pricing.json': pricingJson,
    'README.md': readmeMd,
    'docs/DEPLOYMENT-AND-PRICING.md': pricingMd,
    [`deploy/systemd/${spec.slug}.service`]: systemdService,
    [`deploy/systemd/${spec.slug}-guardian.service`]: guardianService,
    'deploy/docker/Dockerfile': dockerfile,
    'deploy/docker/docker-compose.yml': dockerCompose,
    'deploy/cloudflare/failover-worker/wrangler.jsonc': failoverWrangler,
    'deploy/cloudflare/failover-worker/worker.js': failoverWorkerJs,
    'deploy/cloudflare/failover-worker/worker.test.mjs': failoverWorkerTest,
    '.github/workflows/ci.yml': ciYaml,
    'test/generated.test.mjs': generatedTest,
  };

  if (spec.features.cloudLlm) {
    files['deploy/cloudflare/cloud-llm/wrangler.jsonc'] = cloudLlmWrangler;
    files['deploy/cloudflare/cloud-llm/worker.js'] = cloudLlmWorkerJs;
  }

  return files;
}
