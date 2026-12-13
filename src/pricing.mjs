import { ceilDiv, formatAtomicToUsdc, formatCentsToUsd } from './math.mjs';

/**
 * Commercial pricing catalog in integer USD cents (BigInt).
 */
export const TIER_CATALOG = Object.freeze({
  starter: Object.freeze({
    label: 'Starter Launch',
    setupCents: 450000n, // $4,500.00
    monthlyCents: 75000n, // $750.00
    includedEndpoints: 25n,
    includedChains: 2n,
    includesFailover: false,
    includesMcp: false,
    includesUserOp: false,
    includesCloudLlm: false,
  }),
  growth: Object.freeze({
    label: 'Growth Multi-Chain',
    setupCents: 1250000n, // $12,500.00
    monthlyCents: 250000n, // $2,500.00
    includedEndpoints: 100n,
    includedChains: 4n,
    includesFailover: true,
    includesMcp: true,
    includesUserOp: false,
    includesCloudLlm: false,
  }),
  institutional: Object.freeze({
    label: 'Institutional Multi-Cloud',
    setupCents: 2500000n, // $25,000.00
    monthlyCents: 500000n, // $5,000.00
    includedEndpoints: 500n,
    includedChains: 5n,
    includesFailover: true,
    includesMcp: true,
    includesUserOp: true,
    includesCloudLlm: true,
  }),
});

const ADDON_RATES = Object.freeze({
  extraChain: { setupCents: 150000n, monthlyCents: 25000n },
  extraEndpointBlock: { blockSize: 25n, setupCents: 200000n, monthlyCents: 30000n },
  incentivUserOp: { setupCents: 250000n, monthlyCents: 40000n },
  cloudflareFailover: { setupCents: 200000n, monthlyCents: 50000n },
  cloudLlm: { setupCents: 150000n, monthlyCents: 35000n },
  mcp: { setupCents: 100000n, monthlyCents: 15000n },
});

/**
 * Computes exact BigInt commercial pricing & per-call unit economics for a normalized client spec.
 *
 * @param {object} spec
 * @returns {object}
 */
export function computePricingPlan(spec) {
  const tierDef = TIER_CATALOG[spec.tier];
  const chainCount = BigInt(Object.keys(spec.chains).length);
  const endpointCount = BigInt(spec.endpoints.length);

  const lineItems = [
    {
      code: `tier_${spec.tier}`,
      description: `${tierDef.label} base package (up to ${tierDef.includedEndpoints} endpoints, ${tierDef.includedChains} chains)`,
      setupCents: tierDef.setupCents,
      monthlyCents: tierDef.monthlyCents,
      included: false,
    },
  ];

  if (chainCount > tierDef.includedChains) {
    const extraChains = chainCount - tierDef.includedChains;
    lineItems.push({
      code: 'extra_chains',
      description: `${extraChains} additional settlement chain(s) beyond tier allowance`,
      setupCents: extraChains * ADDON_RATES.extraChain.setupCents,
      monthlyCents: extraChains * ADDON_RATES.extraChain.monthlyCents,
      included: false,
    });
  }

  if (endpointCount > tierDef.includedEndpoints) {
    const overage = endpointCount - tierDef.includedEndpoints;
    const blocks = ceilDiv(overage, ADDON_RATES.extraEndpointBlock.blockSize);
    lineItems.push({
      code: 'extra_endpoints',
      description: `${blocks} x 25-endpoint expansion block(s)`,
      setupCents: blocks * ADDON_RATES.extraEndpointBlock.setupCents,
      monthlyCents: blocks * ADDON_RATES.extraEndpointBlock.monthlyCents,
      included: false,
    });
  }

  if (spec.features.cloudflareFailover) {
    lineItems.push({
      code: 'cloudflare_failover',
      description: 'Multi-cloud Cloudflare edge cache & active-active failover worker',
      setupCents: tierDef.includesFailover ? 0n : ADDON_RATES.cloudflareFailover.setupCents,
      monthlyCents: tierDef.includesFailover ? 0n : ADDON_RATES.cloudflareFailover.monthlyCents,
      included: tierDef.includesFailover,
    });
  }

  if (spec.features.mcp) {
    lineItems.push({
      code: 'mcp_server',
      description: 'Non-custodial stdio MCP server + agent discovery pack (.well-known, A2A, ERC-8004)',
      setupCents: tierDef.includesMcp ? 0n : ADDON_RATES.mcp.setupCents,
      monthlyCents: tierDef.includesMcp ? 0n : ADDON_RATES.mcp.monthlyCents,
      included: tierDef.includesMcp,
    });
  }

  if (spec.features.incentivUserOp) {
    lineItems.push({
      code: 'incentiv_userop',
      description: 'Incentiv ERC-4337 Smart Account gasless USDC paymaster rail',
      setupCents: tierDef.includesUserOp ? 0n : ADDON_RATES.incentivUserOp.setupCents,
      monthlyCents: tierDef.includesUserOp ? 0n : ADDON_RATES.incentivUserOp.monthlyCents,
      included: tierDef.includesUserOp,
    });
  }

  if (spec.features.cloudLlm) {
    lineItems.push({
      code: 'cloud_llm',
      description: 'Cloudflare Workers AI OpenAI-compatible serverless inference adapter',
      setupCents: tierDef.includesCloudLlm ? 0n : ADDON_RATES.cloudLlm.setupCents,
      monthlyCents: tierDef.includesCloudLlm ? 0n : ADDON_RATES.cloudLlm.monthlyCents,
      included: tierDef.includesCloudLlm,
    });
  }

  let setupTotalCents = 0n;
  let monthlyTotalCents = 0n;
  for (const item of lineItems) {
    setupTotalCents += item.setupCents;
    monthlyTotalCents += item.monthlyCents;
  }

  let minAtomic = null;
  let maxAtomic = 0n;
  let sweepAtomic = 0n;
  for (const ep of spec.endpoints) {
    const atomic = BigInt(ep.priceAtomicString);
    if (minAtomic === null || atomic < minAtomic) {
      minAtomic = atomic;
    }
    if (atomic > maxAtomic) {
      maxAtomic = atomic;
    }
    sweepAtomic += atomic;
  }
  const safeMinAtomic = minAtomic ?? 0n;
  const avgAtomic = endpointCount > 0n ? sweepAtomic / endpointCount : 0n;

  // 1 cent USD = 10,000 atomic micro-USDC (since $1.00 = 1,000,000 atomic USDC)
  const monthlyTargetAtomic = monthlyTotalCents * 10000n;
  const monthlyBreakevenCalls = avgAtomic > 0n ? ceilDiv(monthlyTargetAtomic, avgAtomic) : 0n;
  const annualContractCents = setupTotalCents + monthlyTotalCents * 12n;

  return {
    currency: 'USD',
    tier: spec.tier,
    tierLabel: tierDef.label,
    setupTotalCents: setupTotalCents.toString(),
    setupTotalUsd: formatCentsToUsd(setupTotalCents),
    monthlyTotalCents: monthlyTotalCents.toString(),
    monthlyTotalUsd: formatCentsToUsd(monthlyTotalCents),
    annualTotalCents: annualContractCents.toString(),
    annualTotalUsd: formatCentsToUsd(annualContractCents),
    lineItems: lineItems.map((item) => ({
      code: item.code,
      description: item.description,
      included: item.included,
      setupCents: item.setupCents.toString(),
      setupUsd: formatCentsToUsd(item.setupCents),
      monthlyCents: item.monthlyCents.toString(),
      monthlyUsd: formatCentsToUsd(item.monthlyCents),
    })),
    unitEconomics: {
      chainCount: Number(chainCount),
      endpointCount: Number(endpointCount),
      minCallAtomicUsdc: safeMinAtomic.toString(),
      minCallUsdc: formatAtomicToUsdc(safeMinAtomic),
      maxCallAtomicUsdc: maxAtomic.toString(),
      maxCallUsdc: formatAtomicToUsdc(maxAtomic),
      avgCallAtomicUsdc: avgAtomic.toString(),
      avgCallUsdc: formatAtomicToUsdc(avgAtomic),
      fullCatalogSweepAtomicUsdc: sweepAtomic.toString(),
      fullCatalogSweepUsdc: formatAtomicToUsdc(sweepAtomic),
      monthlyBreakevenCallsAtAvgPrice: monthlyBreakevenCalls.toString(),
    },
  };
}

/**
 * Renders an institutional client-facing pricing and deployment guide (zero emojis).
 *
 * @param {object} spec
 * @param {object} pricing
 * @returns {string}
 */
export function renderPricingMarkdown(spec, pricing) {
  const lineRows = pricing.lineItems
    .map(
      (item) =>
        `| ${item.code} | ${item.description} | ${item.included ? 'Included ($0.00)' : item.setupUsd} | ${item.included ? 'Included ($0.00)' : item.monthlyUsd} |`
    )
    .join('\n');

  const epRows = spec.endpoints
    .map(
      (ep) =>
        `| \`${ep.method} ${ep.path}\` | ${ep.title} | ${ep.mode} | ${ep.priceUsdc} USDC (${ep.priceAtomicString} atomic) |`
    )
    .join('\n');

  return `# ${spec.brandName} - Deployment & Commercial Pricing Specification

**Operator:** ${spec.operatorName}
**Primary Domain:** \`https://${spec.domain}\`
**Package Tier:** ${pricing.tierLabel} (\`${pricing.tier}\`)
**Settlement Architecture:** Non-custodial x402 v2 rails (direct client wallet settlement, zero pooled custody)

---

## 1. Commercial Package Summary

| Metric | Value |
| --- | --- |
| **One-Time Implementation & Multi-Cloud Setup** | **${pricing.setupTotalUsd}** |
| **Monthly Managed SRE, Guardian & Edge Failover** | **${pricing.monthlyTotalUsd} / month** |
| **First-Year Total Contract Value** | **${pricing.annualTotalUsd}** |
| **Enabled Settlement Chains** | ${pricing.unitEconomics.chainCount} |
| **Configured Paid Endpoints** | ${pricing.unitEconomics.endpointCount} |

### Line-Item Breakdown

| Code | Scope | Setup | Monthly |
| --- | --- | --- | --- |
${lineRows}

---

## 2. Per-Call Unit Economics (Integer Atomic Math)

| Metric | Value |
| --- | --- |
| **Minimum Call Price** | ${pricing.unitEconomics.minCallUsdc} USDC (${pricing.unitEconomics.minCallAtomicUsdc} micro-USDC) |
| **Maximum Call Price** | ${pricing.unitEconomics.maxCallUsdc} USDC (${pricing.unitEconomics.maxCallAtomicUsdc} micro-USDC) |
| **Average Call Price** | ${pricing.unitEconomics.avgCallUsdc} USDC (${pricing.unitEconomics.avgCallAtomicUsdc} micro-USDC) |
| **Full Catalog Single-Sweep Cost** | ${pricing.unitEconomics.fullCatalogSweepUsdc} USDC (${pricing.unitEconomics.fullCatalogSweepAtomicUsdc} micro-USDC) |
| **Monthly Platform Break-Even Volume** | ${pricing.unitEconomics.monthlyBreakevenCallsAtAvgPrice} paid calls/month |

---

## 3. Configured Paid Endpoints

| Route | Title | Execution Mode | Price |
| --- | --- | --- | --- |
${epRows}

---

## 4. Multi-Cloud Production Rollout Checklist

1. **Provision Origins:** Deploy \`deploy/systemd/${spec.slug}.service\` and \`${spec.slug}-guardian.service\` on primary (\`${spec.deployment.primaryRegion}\`) and standby (\`${spec.deployment.standbyRegion}\`).
2. **Edge Failover:** Deploy \`deploy/cloudflare/failover-worker\` with \`PRIMARY_ORIGIN=${spec.deployment.primaryOrigin}\` and \`STANDBY_ORIGIN=${spec.deployment.standbyOrigin}\`. Discovery GETs are edge-cached for 60s; paid POSTs never auto-replay to prevent double charging.
3. **Cloud LLM (Optional):** Deploy \`deploy/cloudflare/cloud-llm\` and store its shared secret in \`CLOUD_LLM_AUTH_SECRET\`.
4. **Verification Gate:** Run \`npm test\` before go-live to confirm 402 multi-chain challenges, Ed25519 receipt signing, replay protection, and MCP stdio readiness.
`;
}
