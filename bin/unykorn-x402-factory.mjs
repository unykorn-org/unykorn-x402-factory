#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { validateClientSpec } from '../src/schema.mjs';
import { computePricingPlan } from '../src/pricing.mjs';
import { generateProject } from '../src/generator.mjs';
import { CHAIN_REGISTRY } from '../src/chains.mjs';

const DEFAULT_SAMPLE_ADDRESSES = {
  base: '0x1111111111111111111111111111111111111111',
  incentiv: '0x1111111111111111111111111111111111111111',
  polygon: '0x1111111111111111111111111111111111111111',
  solana: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
  stellar: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
};

function parseFlags(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }
  return { command: positionals[0] || 'help', flags };
}

function readSpecFile(specPath) {
  const abs = path.resolve(specPath);
  const raw = fs.readFileSync(abs, 'utf8');
  return JSON.parse(raw);
}

function printHelp() {
  console.log(`unykorn-x402-factory - Non-custodial Multi-Chain x402 API & MCP Generator

Usage:
  unykorn-x402-factory init     --out <spec.json> --slug <slug> --name <brand> --domain <host> [--chains base,incentiv,polygon,solana,stellar] [--tier starter|growth|institutional]
  unykorn-x402-factory validate --spec <spec.json>
  unykorn-x402-factory pricing  --spec <spec.json> [--json]
  unykorn-x402-factory generate --spec <spec.json> --out <dir> [--force]

Supported chains: ${Object.keys(CHAIN_REGISTRY).join(', ')}
`);
}

function runInit(flags) {
  const slug = String(flags.slug || '').trim();
  const brandName = String(flags.name || '').trim();
  const domain = String(flags.domain || '').trim();
  const outPath = String(flags.out || `${slug || 'client'}-spec.json`);
  const operatorName = String(flags.operator || brandName || 'Client Operator').trim();
  const tier = String(flags.tier || 'growth').trim().toLowerCase();
  const chainList = String(flags.chains || 'base,incentiv,polygon,solana,stellar')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (!slug || !brandName || !domain) {
    console.error('Error: init requires --slug, --name, and --domain');
    process.exitCode = 1;
    return;
  }

  const chains = {};
  for (const chainId of chainList) {
    if (!CHAIN_REGISTRY[chainId]) {
      console.error(`Error: unsupported chain "${chainId}"`);
      process.exitCode = 1;
      return;
    }
    chains[chainId] = {
      enabled: true,
      payTo: DEFAULT_SAMPLE_ADDRESSES[chainId],
      ...(chainId === 'incentiv' ? { userOpEnabled: true } : {}),
    };
  }

  const starterSpec = {
    slug,
    brandName,
    operatorName,
    domain,
    tier,
    erc8004: {
      chain: 'eip155:8453',
      agentId: '0',
      registry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
    },
    features: {
      mcp: true,
      cloudflareFailover: true,
      cloudLlm: tier === 'institutional',
      incentivUserOp: Boolean(chains.incentiv),
      guardian: true,
      statusDashboard: true,
    },
    chains,
    endpoints: [
      {
        id: `${slug}-echo-verify`,
        method: 'POST',
        path: '/v1/verify-payload',
        title: `${brandName} Payload Attestation`,
        description: 'Computes deterministic SHA-256 attestation digest for submitted JSON payload.',
        category: 'attestation',
        tags: ['attestation', 'x402'],
        priceUsdc: '0.002000',
        mode: 'deterministic',
      },
      {
        id: `${slug}-metrics-read`,
        method: 'GET',
        path: '/v1/market-snapshot',
        title: `${brandName} Market Snapshot`,
        description: 'Returns structured real-time oracle/market snapshot over paid x402 rail.',
        category: 'data',
        tags: ['data', 'snapshot'],
        priceUsdc: '0.005000',
        mode: 'deterministic',
      },
    ],
    deployment: {
      primaryRegion: 'oci-iad',
      standbyRegion: 'aws-eu-west-1',
      primaryOrigin: `https://origin-a.${domain}`,
      standbyOrigin: `https://origin-b.${domain}`,
      port: 8402,
    },
  };

  const check = validateClientSpec(starterSpec);
  if (!check.valid) {
    console.error('Generated starter spec failed validation:\n- ' + check.errors.join('\n- '));
    process.exitCode = 1;
    return;
  }

  const absOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, JSON.stringify(starterSpec, null, 2) + '\n', 'utf8');
  console.log(`Initialized client spec: ${absOut}`);
  console.log('NOTE: Replace placeholder payTo addresses with the client non-custodial treasury wallets before deployment.');
}

function runValidate(flags) {
  if (!flags.spec) {
    console.error('Error: validate requires --spec <file>');
    process.exitCode = 1;
    return;
  }
  const spec = readSpecFile(flags.spec);
  const { valid, errors, normalized } = validateClientSpec(spec);
  if (!valid) {
    console.error('INVALID SPEC:\n- ' + errors.join('\n- '));
    process.exitCode = 1;
    return;
  }
  console.log(
    JSON.stringify(
      {
        valid: true,
        slug: normalized.slug,
        domain: normalized.domain,
        tier: normalized.tier,
        chains: Object.keys(normalized.chains),
        endpoints: normalized.endpoints.length,
      },
      null,
      2
    )
  );
}

function runPricing(flags) {
  if (!flags.spec) {
    console.error('Error: pricing requires --spec <file>');
    process.exitCode = 1;
    return;
  }
  const spec = readSpecFile(flags.spec);
  const { valid, errors, normalized } = validateClientSpec(spec);
  if (!valid) {
    console.error('INVALID SPEC:\n- ' + errors.join('\n- '));
    process.exitCode = 1;
    return;
  }
  const plan = computePricingPlan(normalized);
  if (flags.json) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  console.log(`Client: ${normalized.brandName} (${normalized.slug})`);
  console.log(`Tier:   ${plan.tierLabel} (${plan.tier})`);
  console.log(`Setup:  ${plan.setupTotalUsd}`);
  console.log(`Monthly:${plan.monthlyTotalUsd}/mo`);
  console.log(`Year 1: ${plan.annualTotalUsd}`);
  console.log(`Chains: ${plan.unitEconomics.chainCount} | Endpoints: ${plan.unitEconomics.endpointCount}`);
  console.log(`Call Price Range: ${plan.unitEconomics.minCallUsdc} - ${plan.unitEconomics.maxCallUsdc} USDC (avg ${plan.unitEconomics.avgCallUsdc} USDC)`);
  console.log(`Break-Even Calls/Mo: ${plan.unitEconomics.monthlyBreakevenCallsAtAvgPrice}`);
}

function runGenerate(flags) {
  if (!flags.spec || !flags.out) {
    console.error('Error: generate requires --spec <file> and --out <dir>');
    process.exitCode = 1;
    return;
  }
  const spec = readSpecFile(flags.spec);
  const result = generateProject({
    spec,
    outDir: flags.out,
    force: Boolean(flags.force),
  });
  console.log(
    JSON.stringify(
      {
        generated: true,
        slug: result.spec.slug,
        outDir: result.outDir,
        fileCount: result.files.length,
        chains: Object.keys(result.spec.chains),
        endpoints: result.spec.endpoints.length,
        setupTotalUsd: result.pricing.setupTotalUsd,
        monthlyTotalUsd: result.pricing.monthlyTotalUsd,
      },
      null,
      2
    )
  );
}

const { command, flags } = parseFlags(process.argv.slice(2));
if (command === 'init') {
  runInit(flags);
} else if (command === 'validate') {
  runValidate(flags);
} else if (command === 'pricing') {
  runPricing(flags);
} else if (command === 'generate') {
  runGenerate(flags);
} else {
  printHelp();
}
