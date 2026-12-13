import { CHAIN_REGISTRY } from '../chains.mjs';

/**
 * Builds the standalone server, math, chain, x402 gate, receipt, status UI, and guardian files
 * for a generated client repository.
 *
 * @param {object} spec Normalized client specification
 * @param {object} pricing Computed BigInt commercial pricing summary
 * @returns {Record<string, string>}
 */
export function buildServerFiles(spec, pricing) {
  const clientChainDetails = {};
  for (const [chainId, cfg] of Object.entries(spec.chains)) {
    const reg = CHAIN_REGISTRY[chainId];
    clientChainDetails[chainId] = {
      ...reg,
      payTo: cfg.payTo,
      facilitatorUrl: cfg.facilitatorUrl,
      userOpEnabled: Boolean(cfg.userOpEnabled),
    };
  }

  const mathFile = `/**
 * Integer-only BigInt financial math utilities.
 */
const USDC_SCALE = 1000000n;

export function parseUsdcToAtomic(value) {
  if (typeof value !== 'string') {
    throw new TypeError('USDC price must be a decimal string');
  }
  const trimmed = value.trim();
  if (!/^\\d+(\\.\\d+)?$/.test(trimmed)) {
    throw new RangeError('Invalid USDC decimal string: ' + value);
  }
  const [whole, frac = ''] = trimmed.split('.');
  if (frac.length > 6) {
    throw new RangeError('USDC supports at most 6 decimal places');
  }
  return BigInt(whole) * USDC_SCALE + BigInt(frac.padEnd(6, '0'));
}

export function formatAtomicToUsdc(atomic) {
  if (typeof atomic !== 'bigint' || atomic < 0n) {
    throw new RangeError('atomic USDC must be a non-negative BigInt');
  }
  const whole = atomic / USDC_SCALE;
  const frac = (atomic % USDC_SCALE).toString().padStart(6, '0');
  return whole.toString() + '.' + frac;
}

export function atomicUsdcToStellarStroops(atomicUsdc) {
  if (typeof atomicUsdc !== 'bigint' || atomicUsdc < 0n) {
    throw new RangeError('atomic USDC must be a non-negative BigInt');
  }
  return atomicUsdc * 10n;
}
`;

  const chainsFile = `import crypto from 'node:crypto';
import { atomicUsdcToStellarStroops, formatAtomicToUsdc } from './math.mjs';

export const ENABLED_CHAINS = Object.freeze(${JSON.stringify(clientChainDetails, null, 2)});

/**
 * Builds non-custodial x402 v2 payment accepts[] for every enabled chain on an endpoint.
 * All amounts use integer-only BigInt arithmetic.
 */
export function buildAcceptsForEndpoint(endpoint, resourceUrl) {
  const priceAtomic = BigInt(endpoint.priceAtomicString);
  const priceUsdc = formatAtomicToUsdc(priceAtomic);
  const accepts = [];

  for (const [chainId, chain] of Object.entries(ENABLED_CHAINS)) {
    if (chainId === 'incentiv') {
      accepts.push({
        scheme: 'incentiv-eoa-tx',
        network: chain.network,
        chainId: chain.chainId,
        maxAmountRequired: priceAtomic.toString(),
        amountUsdc: priceUsdc,
        asset: chain.asset,
        assetSymbol: 'USDC',
        payTo: chain.payTo,
        facilitator: chain.facilitatorUrl,
        resource: resourceUrl,
        description: endpoint.title + ' (Incentiv EOA settlement)',
        mimeType: 'application/json',
        maxTimeoutSeconds: 60,
      });

      if (chain.userOpEnabled) {
        accepts.push({
          scheme: 'incentiv-userop',
          network: chain.network,
          chainId: chain.chainId,
          maxAmountRequired: priceAtomic.toString(),
          amountUsdc: priceUsdc,
          asset: chain.asset,
          assetSymbol: 'USDC',
          payTo: chain.payTo,
          facilitator: chain.facilitatorUrl,
          bundler: chain.bundler,
          entryPoint: chain.accountAbstraction.entryPoint,
          factory: chain.accountAbstraction.factory,
          paymaster: chain.accountAbstraction.paymaster,
          gasToken: 'USDC',
          resource: resourceUrl,
          description: endpoint.title + ' (Incentiv Smart Account USDC Paymaster)',
          mimeType: 'application/json',
          maxTimeoutSeconds: 90,
        });
      }
      continue;
    }

    if (chainId === 'stellar') {
      const stroops = atomicUsdcToStellarStroops(priceAtomic);
      const memoSeed = crypto
        .createHash('sha256')
        .update(endpoint.id + ':' + endpoint.path + ':' + priceAtomic.toString())
        .digest('hex')
        .slice(0, 16);
      accepts.push({
        scheme: 'stellar-pay-first',
        network: chain.network,
        maxAmountRequired: stroops.toString(),
        amountUsdc: priceUsdc,
        amountAtomicUsdc: priceAtomic.toString(),
        asset: chain.asset,
        assetCode: chain.assetCode,
        assetIssuer: chain.assetIssuer,
        payTo: chain.payTo,
        horizonUrl: chain.horizonUrl,
        memoType: 'text',
        memo: 'x402:' + memoSeed,
        resource: resourceUrl,
        description: endpoint.title + ' (Stellar Pubnet USDC pay-first)',
        mimeType: 'application/json',
        maxTimeoutSeconds: 90,
      });
      continue;
    }

    accepts.push({
      scheme: 'exact',
      network: chain.network,
      ...(chain.chainId ? { chainId: chain.chainId } : {}),
      maxAmountRequired: priceAtomic.toString(),
      amountUsdc: priceUsdc,
      asset: chain.asset,
      assetSymbol: 'USDC',
      payTo: chain.payTo,
      facilitator: chain.facilitatorUrl,
      resource: resourceUrl,
      description: endpoint.title + ' (' + chain.name + ')',
      mimeType: 'application/json',
      maxTimeoutSeconds: 60,
    });
  }

  return accepts;
}
`;

  const catalogFile = `export const CLIENT_CONFIG = Object.freeze(${JSON.stringify(
    {
      slug: spec.slug,
      brandName: spec.brandName,
      operatorName: spec.operatorName,
      domain: spec.domain,
      contactEmail: spec.contactEmail,
      supportUrl: spec.supportUrl,
      tier: spec.tier,
      erc8004: spec.erc8004,
      features: spec.features,
      deployment: spec.deployment,
      pricingSummary: {
        setupTotalUsd: pricing.setupTotalUsd,
        monthlyTotalUsd: pricing.monthlyTotalUsd,
        unitEconomics: pricing.unitEconomics,
      },
    },
    null,
    2
  )});

export const ENDPOINTS = Object.freeze(${JSON.stringify(spec.endpoints, null, 2)});

export function findEndpoint(method, pathname) {
  const upper = String(method || 'GET').toUpperCase();
  return ENDPOINTS.find((ep) => ep.method === upper && ep.path === pathname) || null;
}
`;

  const receiptsFile = `import crypto from 'node:crypto';
import { CLIENT_CONFIG } from './catalog.mjs';

/**
 * Generates or loads an Ed25519 keypair for verifiable non-custodial execution receipts,
 * and enforces strict payment-proof replay protection.
 */
export function createReceiptLedger(options = {}) {
  let privateKey;
  let publicKey;
  let keySource = 'ephemeral-startup';

  const envPem = options.privateKeyPem || process.env.RECEIPT_ED25519_PRIVATE_KEY_PEM;
  if (envPem && envPem.trim()) {
    privateKey = crypto.createPrivateKey(envPem.replace(/\\\\n/g, '\\n'));
    publicKey = crypto.createPublicKey(privateKey);
    keySource = 'env-configured';
  } else {
    const pair = crypto.generateKeyPairSync('ed25519');
    privateKey = pair.privateKey;
    publicKey = pair.publicKey;
  }

  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const keyId = crypto.createHash('sha256').update(publicKeyPem).digest('hex').slice(0, 16);
  const usedProofHashes = new Set();
  const recentReceipts = [];

  function registerProofOrThrow(rawProofToken) {
    const hash = crypto.createHash('sha256').update(String(rawProofToken)).digest('hex');
    if (usedProofHashes.has(hash)) {
      const err = new Error('Payment proof has already been redeemed');
      err.code = 'PAYMENT_REPLAY';
      throw err;
    }
    usedProofHashes.add(hash);
    return hash;
  }

  function issueReceipt({ endpoint, network, scheme, amountAtomic, payTo, txHash, payer, proofHash }) {
    const issuedAt = new Date().toISOString();
    const receiptId = CLIENT_CONFIG.slug + '-' + crypto.randomBytes(8).toString('hex');
    const payload = {
      receiptId,
      issuer: CLIENT_CONFIG.domain,
      operator: CLIENT_CONFIG.operatorName,
      issuedAt,
      endpointId: endpoint.id,
      method: endpoint.method,
      path: endpoint.path,
      network,
      scheme,
      amountAtomic: String(amountAtomic),
      payTo,
      payer: payer || 'unknown',
      txHash: txHash || null,
      proofHash,
    };

    if (CLIENT_CONFIG.erc8004) {
      payload.erc8004_feedback_hint = {
        chain: CLIENT_CONFIG.erc8004.chain,
        registry: CLIENT_CONFIG.erc8004.registry,
        agentId: CLIENT_CONFIG.erc8004.agentId,
        tag1: 'x402-delivery',
        tag2: endpoint.id,
        value: 100,
        receiptId,
      };
    }

    const canonical = JSON.stringify(payload);
    const signature = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64');

    const record = {
      ...payload,
      keyId,
      algorithm: 'Ed25519',
      signature,
    };

    recentReceipts.unshift(record);
    if (recentReceipts.length > 50) {
      recentReceipts.pop();
    }
    return record;
  }

  function verifyReceipt(receipt) {
    if (!receipt || typeof receipt !== 'object' || typeof receipt.signature !== 'string') {
      return { valid: false, reason: 'missing_signature' };
    }
    const { signature, keyId: _kid, algorithm: _alg, ...payload } = receipt;
    const canonical = JSON.stringify(payload);
    const ok = crypto.verify(
      null,
      Buffer.from(canonical, 'utf8'),
      publicKey,
      Buffer.from(signature, 'base64')
    );
    return {
      valid: ok,
      keyId,
      receiptId: payload.receiptId || null,
    };
  }

  return {
    keyId,
    keySource,
    publicKeyPem,
    registerProofOrThrow,
    issueReceipt,
    verifyReceipt,
    getReceiptCount: () => usedProofHashes.size,
    getRecentReceipts: () => recentReceipts.slice(0, 10),
  };
}
`;

  const gateFile = `import { buildAcceptsForEndpoint, ENABLED_CHAINS } from './chains.mjs';

/**
 * Decodes incoming PAYMENT-SIGNATURE or X-PAYMENT header (Base64 JSON or plain JSON).
 */
export function decodePaymentHeader(rawHeader) {
  if (!rawHeader || typeof rawHeader !== 'string') {
    return null;
  }
  const trimmed = rawHeader.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
  return JSON.parse(decoded);
}

/**
 * Builds the 402 Payment Required challenge payload + Base64 header.
 */
export function build402Challenge(endpoint, resourceUrl) {
  const accepts = buildAcceptsForEndpoint(endpoint, resourceUrl);
  const challenge = {
    x402Version: 2,
    error: 'payment_required',
    resource: {
      url: resourceUrl,
      description: endpoint.description,
      mimeType: 'application/json',
    },
    accepts,
  };
  const headerValue = Buffer.from(JSON.stringify(challenge), 'utf8').toString('base64');
  return { challenge, headerValue };
}

/**
 * Non-custodial facilitator verifier.
 * Fails closed (503) if facilitator URL is unreachable or unconfigured and no custom verifier is injected.
 */
export async function defaultFacilitatorVerify({ paymentPayload, selectedAccept, facilitatorTimeoutMs = 8000 }) {
  const network = paymentPayload.network || selectedAccept.network;
  const chainEntry = Object.values(ENABLED_CHAINS).find((c) => c.network === network);
  if (!chainEntry) {
    return { verified: false, status: 400, reason: 'unsupported_network' };
  }

  // Stellar pay-first: verify transaction directly against Horizon mainnet (no custody)
  if (chainEntry.id === 'stellar') {
    const txHash = paymentPayload.txHash || paymentPayload.payload?.txHash;
    if (!txHash || !/^[a-fA-F0-9]{64}$/.test(txHash)) {
      return { verified: false, status: 400, reason: 'invalid_stellar_tx_hash' };
    }
    const horizonBase = chainEntry.horizonUrl.replace(/\\/$/, '');
    const res = await fetch(horizonBase + '/transactions/' + txHash, {
      signal: AbortSignal.timeout(facilitatorTimeoutMs),
    });
    if (!res.ok) {
      return { verified: false, status: 402, reason: 'stellar_tx_not_found' };
    }
    const txData = await res.json();
    if (!txData.successful) {
      return { verified: false, status: 402, reason: 'stellar_tx_failed' };
    }
    if (selectedAccept.memo && txData.memo !== selectedAccept.memo) {
      return { verified: false, status: 402, reason: 'stellar_memo_mismatch' };
    }
    return {
      verified: true,
      network,
      scheme: 'stellar-pay-first',
      txHash,
      payer: txData.source_account || 'stellar-payer',
      payTo: selectedAccept.payTo,
      amountAtomic: selectedAccept.maxAmountRequired,
    };
  }

  const facilitatorBase = (process.env.FACILITATOR_URL || chainEntry.facilitatorUrl || '').replace(/\\/$/, '');
  if (!facilitatorBase) {
    return { verified: false, status: 503, reason: 'facilitator_unconfigured' };
  }

  try {
    const verifyRes = await fetch(facilitatorBase + '/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        x402Version: 2,
        paymentPayload,
        paymentRequirements: selectedAccept,
      }),
      signal: AbortSignal.timeout(facilitatorTimeoutMs),
    });
    if (!verifyRes.ok) {
      return { verified: false, status: 402, reason: 'facilitator_rejected_' + verifyRes.status };
    }
    const data = await verifyRes.json();
    if (!data.isValid && !data.valid) {
      return { verified: false, status: 402, reason: data.invalidReason || 'payment_invalid' };
    }
    return {
      verified: true,
      network,
      scheme: selectedAccept.scheme,
      txHash: data.txHash || paymentPayload.txHash || null,
      payer: data.payer || paymentPayload.payer || 'verified-payer',
      payTo: selectedAccept.payTo,
      amountAtomic: selectedAccept.maxAmountRequired,
    };
  } catch {
    return { verified: false, status: 503, reason: 'facilitator_unreachable' };
  }
}
`;

  const statusPageFile = `import { CLIENT_CONFIG, ENDPOINTS } from './catalog.mjs';
import { ENABLED_CHAINS } from './chains.mjs';

/**
 * Renders institutional "Refractive Alabaster Liquid Glass" (light-first) +
 * "Obsidian Vault & Molten Copper / Chrome" (dark toggle) status dashboard.
 * Strictly zero emojis and zero mocked telemetry.
 */
export function renderStatusHtml(snapshot) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const chainRows = Object.entries(ENABLED_CHAINS)
    .map(
      ([id, c]) =>
        '<tr>' +
        '<td><strong>' + esc(c.name) + '</strong><br><span class="mono muted">' + esc(c.network) + '</span></td>' +
        '<td><span class="badge">' + esc(c.schemes.join(', ')) + '</span></td>' +
        '<td class="mono">' + esc(c.payTo) + '</td>' +
        '<td>' + esc(c.symbol) + '</td>' +
        '</tr>'
    )
    .join('');

  const endpointRows = ENDPOINTS.map(
    (ep) =>
      '<tr>' +
      '<td><span class="badge">' + esc(ep.method) + '</span></td>' +
      '<td class="mono">' + esc(ep.path) + '</td>' +
      '<td>' + esc(ep.title) + '</td>' +
      '<td class="mono">' + esc(ep.priceUsdc) + ' USDC</td>' +
      '<td>' + esc(ep.mode) + '</td>' +
      '</tr>'
  ).join('');

  return '<!doctype html>\\n' +
    '<html lang="en" data-theme="light">\\n' +
    '<head>\\n' +
    '  <meta charset="utf-8">\\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1">\\n' +
    '  <title>' + esc(CLIENT_CONFIG.brandName) + ' - Rail Status</title>\\n' +
    '  <style>\\n' +
    '    :root {\\n' +
    '      --bg: #f6f7f9;\\n' +
    '      --surface: rgba(255, 255, 255, 0.84);\\n' +
    '      --border: rgba(18, 24, 38, 0.12);\\n' +
    '      --text: #111827;\\n' +
    '      --muted: #4b5563;\\n' +
    '      --accent: #0f4c81;\\n' +
    '      --ok: #065f46;\\n' +
    '      --ok-bg: rgba(6, 95, 70, 0.1);\\n' +
    '      --shadow: 0 10px 30px rgba(15, 23, 42, 0.06);\\n' +
    '    }\\n' +
    '    [data-theme="dark"] {\\n' +
    '      --bg: #0b0d11;\\n' +
    '      --surface: rgba(20, 24, 32, 0.88);\\n' +
    '      --border: rgba(205, 133, 63, 0.28);\\n' +
    '      --text: #f3f4f6;\\n' +
    '      --muted: #9ca3af;\\n' +
    '      --accent: #d97745;\\n' +
    '      --ok: #34d399;\\n' +
    '      --ok-bg: rgba(52, 211, 153, 0.12);\\n' +
    '      --shadow: 0 14px 36px rgba(0, 0, 0, 0.45);\\n' +
    '    }\\n' +
    '    * { box-sizing: border-box; }\\n' +
    '    body { margin: 0; font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }\\n' +
    '    .wrap { max-width: 1120px; margin: 0 auto; padding: 32px 20px 56px; }\\n' +
    '    header { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 24px; }\\n' +
    '    h1 { margin: 0; font-size: 1.5rem; letter-spacing: -0.02em; }\\n' +
    '    .subtitle { margin: 4px 0 0; color: var(--muted); font-size: 0.92rem; }\\n' +
    '    .btn { border: 1px solid var(--border); background: var(--surface); color: var(--text); padding: 8px 14px; border-radius: 10px; cursor: pointer; font-weight: 600; font-size: 0.85rem; }\\n' +
    '    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 14px; margin-bottom: 22px; }\\n' +
    '    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 18px; box-shadow: var(--shadow); backdrop-filter: blur(14px); margin-bottom: 18px; }\\n' +
    '    .metric-label { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }\\n' +
    '    .metric-val { font-size: 1.45rem; font-weight: 700; margin-top: 6px; }\\n' +
    '    .status-pill { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 0.78rem; font-weight: 700; background: var(--ok-bg); color: var(--ok); }\\n' +
    '    .badge { display: inline-block; padding: 2px 8px; border-radius: 6px; border: 1px solid var(--border); font-size: 0.78rem; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }\\n' +
    '    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85rem; word-break: break-all; }\\n' +
    '    .muted { color: var(--muted); }\\n' +
    '    table { width: 100%; border-collapse: collapse; margin-top: 8px; }\\n' +
    '    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }\\n' +
    '    th { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }\\n' +
    '    a { color: var(--accent); text-decoration: none; }\\n' +
    '    a:hover { text-decoration: underline; }\\n' +
    '  </style>\\n' +
    '</head>\\n' +
    '<body>\\n' +
    '  <div class="wrap">\\n' +
    '    <header>\\n' +
    '      <div>\\n' +
    '        <h1>' + esc(CLIENT_CONFIG.brandName) + '</h1>\\n' +
    '        <p class="subtitle">Operator: ' + esc(CLIENT_CONFIG.operatorName) + ' | Non-Custodial x402 v2 Settlement Infrastructure</p>\\n' +
    '      </div>\\n' +
    '      <div>\\n' +
    '        <span class="status-pill">STATUS: OPERATIONAL</span>\\n' +
    '        <button class="btn" id="themeToggle" type="button">Toggle Obsidian Theme</button>\\n' +
    '      </div>\\n' +
    '    </header>\\n' +
    '    <div class="grid">\\n' +
    '      <div class="card"><div class="metric-label">Primary Domain</div><div class="metric-val mono">' + esc(CLIENT_CONFIG.domain) + '</div></div>\\n' +
    '      <div class="card"><div class="metric-label">Payable Endpoints</div><div class="metric-val">' + esc(ENDPOINTS.length) + '</div></div>\\n' +
    '      <div class="card"><div class="metric-label">Enabled Settlement Rails</div><div class="metric-val">' + esc(Object.keys(ENABLED_CHAINS).length) + '</div></div>\\n' +
    '      <div class="card"><div class="metric-label">Verified Receipts (Live Uptime)</div><div class="metric-val">' + esc(snapshot.metrics.paidSettlements) + '</div></div>\\n' +
    '    </div>\\n' +
    '    <div class="card">\\n' +
    '      <h2>Non-Custodial Settlement Rails</h2>\\n' +
    '      <p class="muted">Payments settle directly to operator-controlled addresses. Zero omnibus custody.</p>\\n' +
    '      <table><thead><tr><th>Network</th><th>Schemes</th><th>PayTo Address</th><th>Asset</th></tr></thead><tbody>' + chainRows + '</tbody></table>\\n' +
    '    </div>\\n' +
    '    <div class="card">\\n' +
    '      <h2>Pay-Per-Call Catalog</h2>\\n' +
    '      <table><thead><tr><th>Method</th><th>Route</th><th>Service</th><th>Price</th><th>Mode</th></tr></thead><tbody>' + endpointRows + '</tbody></table>\\n' +
    '    </div>\\n' +
    '    <div class="card">\\n' +
    '      <h2>Protocol Discovery & Telemetry</h2>\\n' +
    '      <p class="mono">' +
    '        <a href="/health">/health</a> | ' +
    '        <a href="/status.json">/status.json</a> | ' +
    '        <a href="/.well-known/x402">/.well-known/x402</a> | ' +
    '        <a href="/.well-known/agent-card.json">/.well-known/agent-card.json</a> | ' +
    '        <a href="/.well-known/agent-registration.json">/.well-known/agent-registration.json</a> | ' +
    '        <a href="/openapi.json">/openapi.json</a> | ' +
    '        <a href="/llms.txt">/llms.txt</a> | ' +
    '        <a href="/receipts/keys">/receipts/keys</a>' +
    '      </p>\\n' +
    '      <p class="muted mono">Snapshot generated: ' + esc(snapshot.timestamp) + ' | Uptime: ' + esc(snapshot.uptimeSeconds) + 's | Key ID: ' + esc(snapshot.receiptKeyId) + '</p>\\n' +
    '    </div>\\n' +
    '  </div>\\n' +
    '  <script>\\n' +
    '    const btn = document.getElementById("themeToggle");\\n' +
    '    btn.addEventListener("click", () => {\\n' +
    '      const root = document.documentElement;\\n' +
    '      const dark = root.getAttribute("data-theme") === "dark";\\n' +
    '      root.setAttribute("data-theme", dark ? "light" : "dark");\\n' +
    '      btn.textContent = dark ? "Toggle Obsidian Theme" : "Toggle Alabaster Theme";\\n' +
    '    });\\n' +
    '  </script>\\n' +
    '</body>\\n' +
    '</html>\\n';
}
`;

  const serverFile = `import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLIENT_CONFIG, ENDPOINTS, findEndpoint } from './catalog.mjs';
import { ENABLED_CHAINS, buildAcceptsForEndpoint } from './chains.mjs';
import { createReceiptLedger } from './receipts.mjs';
import { build402Challenge, decodePaymentHeader, defaultFacilitatorVerify } from './x402-gate.mjs';
import { renderStatusHtml } from './status-page.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': contentType });
  res.end(text);
}

async function readJsonBody(req, maxBytes = 262144) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Request body too large'), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

async function executeEndpointWork(endpoint, input, reqUrl) {
  if (endpoint.mode === 'llm') {
    const llmUrl = process.env.CLOUD_LLM_URL || CLIENT_CONFIG.deployment.cloudLlmUrl;
    const llmSecret = process.env.CLOUD_LLM_AUTH_SECRET || '';
    if (!llmUrl || !llmSecret) {
      throw Object.assign(new Error('Cloud LLM backend credentials not configured'), { statusCode: 503, code: 'llm_unconfigured' });
    }
    const upstreamRes = await fetch(llmUrl.replace(/\\/$/, '') + '/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + llmSecret,
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(30000),
    });
    const text = await upstreamRes.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    if (!upstreamRes.ok) {
      throw Object.assign(new Error('Cloud LLM upstream returned ' + upstreamRes.status), { statusCode: 502, details: parsed });
    }
    return parsed;
  }

  if (endpoint.mode === 'proxy') {
    const upstreamBase = process.env.UPSTREAM_BASE_URL || CLIENT_CONFIG.deployment.upstreamBaseUrl;
    if (!upstreamBase) {
      throw Object.assign(new Error('Upstream proxy URL not configured'), { statusCode: 503, code: 'upstream_unconfigured' });
    }
    const target = upstreamBase.replace(/\\/$/, '') + endpoint.upstreamPath + (reqUrl.search || '');
    const upstreamRes = await fetch(target, {
      method: endpoint.method,
      headers: { 'content-type': 'application/json' },
      ...(endpoint.method === 'POST' ? { body: JSON.stringify(input) } : {}),
      signal: AbortSignal.timeout(20000),
    });
    const text = await upstreamRes.text();
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  }

  // Deterministic non-custodial JSON utility response
  const inputCanonical = JSON.stringify(input || {});
  const digest = crypto.createHash('sha256').update(endpoint.id + ':' + inputCanonical).digest('hex');
  return {
    endpointId: endpoint.id,
    title: endpoint.title,
    operator: CLIENT_CONFIG.operatorName,
    domain: CLIENT_CONFIG.domain,
    deterministicHash: digest,
    query: Object.fromEntries(reqUrl.searchParams.entries()),
    inputEcho: input,
    timestamp: new Date().toISOString(),
  };
}

export function createApp(options = {}) {
  const startedAtMs = Date.now();
  const ledger = createReceiptLedger({ privateKeyPem: options.privateKeyPem });
  const verifyPayment = options.verifyPayment || defaultFacilitatorVerify;
  const metrics = {
    totalRequests: 0,
    challenges402: 0,
    paidSettlements: 0,
    rejectedPayments: 0,
    replayAttempts: 0,
  };

  function getStatusSnapshot() {
    return {
      status: 'operational',
      brandName: CLIENT_CONFIG.brandName,
      operatorName: CLIENT_CONFIG.operatorName,
      domain: CLIENT_CONFIG.domain,
      tier: CLIENT_CONFIG.tier,
      nonCustodial: true,
      integerOnlyMath: true,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      timestamp: new Date().toISOString(),
      receiptKeyId: ledger.keyId,
      receiptKeySource: ledger.keySource,
      chains: Object.keys(ENABLED_CHAINS),
      endpointCount: ENDPOINTS.length,
      metrics: { ...metrics },
    };
  }

  function buildOpenApiSpec() {
    const paths = {};
    for (const ep of ENDPOINTS) {
      if (!paths[ep.path]) {
        paths[ep.path] = {};
      }
      paths[ep.path][ep.method.toLowerCase()] = {
        operationId: ep.id,
        summary: ep.title,
        description: ep.description + ' (Price: ' + ep.priceUsdc + ' USDC)',
        tags: ep.tags,
        'x-x402-price-usdc': ep.priceUsdc,
        'x-x402-price-atomic': ep.priceAtomicString,
        responses: {
          '200': { description: 'Paid execution result with Ed25519 receipt' },
          '402': { description: 'x402 v2 multi-chain payment challenge' },
        },
      };
    }
    return {
      openapi: '3.1.0',
      info: {
        title: CLIENT_CONFIG.brandName,
        version: '1.0.0',
        description: 'Non-custodial multi-chain x402 API gateway operated by ' + CLIENT_CONFIG.operatorName,
      },
      servers: [{ url: 'https://' + CLIENT_CONFIG.domain }],
      paths,
    };
  }

  function buildWellKnownX402() {
    return {
      x402Version: 2,
      name: CLIENT_CONFIG.brandName,
      operator: CLIENT_CONFIG.operatorName,
      domain: CLIENT_CONFIG.domain,
      nonCustodial: true,
      networks: Object.values(ENABLED_CHAINS).map((c) => ({
        id: c.id,
        network: c.network,
        asset: c.asset,
        symbol: c.symbol,
        payTo: c.payTo,
        schemes: c.schemes,
      })),
      resources: ENDPOINTS.map((ep) => ({
        id: ep.id,
        method: ep.method,
        url: 'https://' + CLIENT_CONFIG.domain + ep.path,
        description: ep.description,
        priceUsdc: ep.priceUsdc,
        accepts: buildAcceptsForEndpoint(ep, 'https://' + CLIENT_CONFIG.domain + ep.path),
      })),
    };
  }

  const server = http.createServer(async (req, res) => {
    metrics.totalRequests += 1;
    const reqUrl = new URL(req.url || '/', 'http://' + (req.headers.host || 'localhost'));
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (method === 'GET' && pathname === '/health') {
        return sendJson(res, 200, {
          ok: true,
          status: 'healthy',
          brandName: CLIENT_CONFIG.brandName,
          domain: CLIENT_CONFIG.domain,
          chains: Object.keys(ENABLED_CHAINS),
          endpoints: ENDPOINTS.length,
          timestamp: new Date().toISOString(),
        });
      }

      if (method === 'GET' && pathname === '/status.json') {
        return sendJson(res, 200, getStatusSnapshot());
      }

      if (method === 'GET' && pathname === '/status') {
        return sendText(res, 200, renderStatusHtml(getStatusSnapshot()), 'text/html; charset=utf-8');
      }

      if (method === 'GET' && pathname === '/catalog') {
        return sendJson(res, 200, {
          brandName: CLIENT_CONFIG.brandName,
          operatorName: CLIENT_CONFIG.operatorName,
          domain: CLIENT_CONFIG.domain,
          chains: Object.values(ENABLED_CHAINS).map((c) => ({
            id: c.id,
            name: c.name,
            network: c.network,
            schemes: c.schemes,
            payTo: c.payTo,
            asset: c.asset,
          })),
          endpoints: ENDPOINTS,
        });
      }

      if (method === 'GET' && pathname === '/pricing.json') {
        const pricingPath = path.join(ROOT_DIR, 'pricing.json');
        if (fs.existsSync(pricingPath)) {
          return sendText(res, 200, fs.readFileSync(pricingPath, 'utf8'), 'application/json; charset=utf-8');
        }
        return sendJson(res, 200, CLIENT_CONFIG.pricingSummary);
      }

      if (method === 'GET' && pathname === '/.well-known/x402') {
        return sendJson(res, 200, buildWellKnownX402());
      }

      if (method === 'GET' && pathname === '/.well-known/x402-incentiv') {
        if (!ENABLED_CHAINS.incentiv) {
          return sendJson(res, 404, { error: 'incentiv_not_enabled' });
        }
        return sendJson(res, 200, {
          x402Version: 2,
          chain: ENABLED_CHAINS.incentiv,
          payTo: ENABLED_CHAINS.incentiv.payTo,
          userOpEnabled: ENABLED_CHAINS.incentiv.userOpEnabled,
          resources: ENDPOINTS.map((ep) => ({
            id: ep.id,
            method: ep.method,
            url: 'https://' + CLIENT_CONFIG.domain + ep.path,
            priceUsdc: ep.priceUsdc,
            priceAtomic: ep.priceAtomicString,
          })),
        });
      }

      if (method === 'GET' && pathname === '/.well-known/agent-card.json') {
        return sendJson(res, 200, {
          name: CLIENT_CONFIG.brandName,
          description: 'Non-custodial x402 API gateway operated by ' + CLIENT_CONFIG.operatorName,
          url: 'https://' + CLIENT_CONFIG.domain,
          version: '1.0.0',
          capabilities: {
            streaming: false,
            pushNotifications: false,
            stateTransitionHistory: false,
          },
          skills: ENDPOINTS.map((ep) => ({
            id: ep.id,
            name: ep.title,
            description: ep.description,
            tags: ep.tags,
          })),
        });
      }

      if (method === 'GET' && pathname === '/.well-known/agent-registration.json') {
        return sendJson(res, 200, {
          type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
          name: CLIENT_CONFIG.brandName,
          description: 'Multi-chain non-custodial x402 service rail by ' + CLIENT_CONFIG.operatorName,
          active: true,
          registrations: CLIENT_CONFIG.erc8004
            ? [
                {
                  agentId: CLIENT_CONFIG.erc8004.agentId,
                  agentRegistry: CLIENT_CONFIG.erc8004.chain + ':' + CLIENT_CONFIG.erc8004.registry,
                },
              ]
            : [],
          services: [
            { name: 'web', endpoint: 'https://' + CLIENT_CONFIG.domain },
            { name: 'x402', endpoint: 'https://' + CLIENT_CONFIG.domain + '/.well-known/x402' },
            { name: 'A2A', endpoint: 'https://' + CLIENT_CONFIG.domain + '/.well-known/agent-card.json' },
          ],
        });
      }

      if (method === 'GET' && pathname === '/openapi.json') {
        return sendJson(res, 200, buildOpenApiSpec());
      }

      if (method === 'GET' && pathname === '/llms.txt') {
        const lines = [
          '# ' + CLIENT_CONFIG.brandName,
          '> Non-custodial x402 v2 API infrastructure by ' + CLIENT_CONFIG.operatorName,
          '',
          '- Discovery: https://' + CLIENT_CONFIG.domain + '/.well-known/x402',
          '- OpenAPI: https://' + CLIENT_CONFIG.domain + '/openapi.json',
          '- Status: https://' + CLIENT_CONFIG.domain + '/status',
          '- Chains: ' + Object.values(ENABLED_CHAINS).map((c) => c.network).join(', '),
          '',
          '## Endpoints',
          ...ENDPOINTS.map((ep) => '- ' + ep.method + ' ' + ep.path + ' (' + ep.priceUsdc + ' USDC): ' + ep.description),
        ];
        return sendText(res, 200, lines.join('\\n') + '\\n');
      }

      if (method === 'GET' && pathname === '/receipts/keys') {
        return sendJson(res, 200, {
          keyId: ledger.keyId,
          keySource: ledger.keySource,
          algorithm: 'Ed25519',
          publicKeyPem: ledger.publicKeyPem,
        });
      }

      if (method === 'POST' && pathname === '/receipts/verify') {
        const body = await readJsonBody(req);
        const verification = ledger.verifyReceipt(body.receipt || body);
        return sendJson(res, verification.valid ? 200 : 400, verification);
      }

      if (method === 'POST' && pathname === '/__validate') {
        const body = await readJsonBody(req);
        const target = findEndpoint(body.method || 'POST', body.path || '');
        if (!target) {
          return sendJson(res, 404, { valid: false, error: 'endpoint_not_found' });
        }
        return sendJson(res, 200, {
          valid: true,
          endpoint: target.id,
          priceUsdc: target.priceUsdc,
          priceAtomic: target.priceAtomicString,
          chains: Object.keys(ENABLED_CHAINS),
        });
      }

      const endpoint = findEndpoint(method, pathname);
      if (!endpoint) {
        return sendJson(res, 404, { error: 'not_found', path: pathname });
      }

      const resourceUrl = 'https://' + CLIENT_CONFIG.domain + endpoint.path;
      const rawPaymentHeader = req.headers['payment-signature'] || req.headers['x-payment'];
      if (!rawPaymentHeader) {
        metrics.challenges402 += 1;
        const { challenge, headerValue } = build402Challenge(endpoint, resourceUrl);
        return sendJson(res, 402, challenge, { 'payment-required': headerValue });
      }

      let paymentPayload;
      try {
        paymentPayload = decodePaymentHeader(String(rawPaymentHeader));
      } catch {
        metrics.rejectedPayments += 1;
        return sendJson(res, 400, { error: 'invalid_payment_header' });
      }

      const accepts = buildAcceptsForEndpoint(endpoint, resourceUrl);
      const selectedAccept =
        accepts.find(
          (a) =>
            (!paymentPayload.network || a.network === paymentPayload.network) &&
            (!paymentPayload.scheme || a.scheme === paymentPayload.scheme)
        ) || accepts[0];

      const verification = await verifyPayment({
        paymentPayload,
        selectedAccept,
        endpoint,
        resourceUrl,
      });

      if (!verification || !verification.verified) {
        metrics.rejectedPayments += 1;
        return sendJson(res, verification?.status || 402, {
          error: verification?.reason || 'payment_verification_failed',
        });
      }

      let proofHash;
      try {
        proofHash = ledger.registerProofOrThrow(String(rawPaymentHeader));
      } catch (err) {
        if (err.code === 'PAYMENT_REPLAY') {
          metrics.replayAttempts += 1;
          return sendJson(res, 409, { error: 'payment_replay_detected' });
        }
        throw err;
      }

      const inputBody = method === 'POST' ? await readJsonBody(req) : {};
      const result = await executeEndpointWork(endpoint, inputBody, reqUrl);

      const receipt = ledger.issueReceipt({
        endpoint,
        network: verification.network || selectedAccept.network,
        scheme: verification.scheme || selectedAccept.scheme,
        amountAtomic: verification.amountAtomic || selectedAccept.maxAmountRequired,
        payTo: verification.payTo || selectedAccept.payTo,
        txHash: verification.txHash || null,
        payer: verification.payer || 'verified-payer',
        proofHash,
      });

      metrics.paidSettlements += 1;
      const paymentResponseHeader = Buffer.from(JSON.stringify(receipt), 'utf8').toString('base64');
      return sendJson(
        res,
        200,
        {
          ok: true,
          endpoint: endpoint.id,
          result,
          receipt,
        },
        { 'payment-response': paymentResponseHeader }
      );
    } catch (err) {
      const code = err?.statusCode || 500;
      return sendJson(res, code, {
        error: err?.code || 'internal_error',
        message: err?.message || 'Unexpected error',
      });
    }
  });

  return {
    server,
    ledger,
    getMetrics: () => ({ ...metrics }),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number.parseInt(process.env.PORT || '${spec.deployment.port}', 10);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createApp();
  server.listen(port, host, () => {
    console.log(CLIENT_CONFIG.brandName + ' listening on http://' + host + ':' + port);
  });
}
`;

  const guardianFile = `import { CLIENT_CONFIG, ENDPOINTS } from '../src/catalog.mjs';

const PRIMARY_ORIGIN = (process.env.PRIMARY_ORIGIN || '${spec.deployment.primaryOrigin}').replace(/\\/$/, '');
const STANDBY_ORIGIN = (process.env.STANDBY_ORIGIN || '${spec.deployment.standbyOrigin}').replace(/\\/$/, '');

async function probeTarget(label, origin) {
  const checks = [];
  const sampleEndpoint = ENDPOINTS[0];
  const targets = [
    { path: '/health', expectedStatus: 200 },
    { path: '/.well-known/x402', expectedStatus: 200 },
    { path: sampleEndpoint.path, method: sampleEndpoint.method, expectedStatus: 402 },
  ];

  for (const t of targets) {
    const start = Date.now();
    try {
      const res = await fetch(origin + t.path, {
        method: t.method || 'GET',
        signal: AbortSignal.timeout(8000),
      });
      checks.push({
        path: t.path,
        ok: res.status === t.expectedStatus,
        status: res.status,
        expected: t.expectedStatus,
        ms: Date.now() - start,
      });
    } catch (err) {
      checks.push({
        path: t.path,
        ok: false,
        status: 0,
        expected: t.expectedStatus,
        ms: Date.now() - start,
        error: err.message,
      });
    }
  }

  return {
    label,
    origin,
    healthy: checks.every((c) => c.ok),
    checks,
  };
}

const results = await Promise.all([
  probeTarget('primary', PRIMARY_ORIGIN),
  probeTarget('standby', STANDBY_ORIGIN),
]);

const allHealthy = results.some((r) => r.healthy);
const report = {
  brandName: CLIENT_CONFIG.brandName,
  domain: CLIENT_CONFIG.domain,
  timestamp: new Date().toISOString(),
  operational: allHealthy,
  origins: results,
};

console.log(JSON.stringify(report, null, 2));
if (!allHealthy) {
  process.exitCode = 1;
}
`;

  return {
    'src/math.mjs': mathFile,
    'src/chains.mjs': chainsFile,
    'src/catalog.mjs': catalogFile,
    'src/receipts.mjs': receiptsFile,
    'src/x402-gate.mjs': gateFile,
    'src/status-page.mjs': statusPageFile,
    'src/server.mjs': serverFile,
    'scripts/guardian.mjs': guardianFile,
  };
}
