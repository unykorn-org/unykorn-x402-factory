import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  parseUsdcToAtomic,
  formatAtomicToUsdc,
  atomicUsdcToStellarStroops,
  formatCentsToUsd,
  ceilDiv,
} from '../src/math.mjs';
import { isValidChainAddress } from '../src/chains.mjs';
import { validateClientSpec } from '../src/schema.mjs';
import { computePricingPlan } from '../src/pricing.mjs';
import { generateProject } from '../src/generator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PRESETS_DIR = path.join(ROOT_DIR, 'presets');
const CLI_PATH = path.join(ROOT_DIR, 'bin', 'unykorn-x402-factory.mjs');

test('integer BigInt financial math handles micro-USDC, stroops, and USD cents cleanly', () => {
  assert.equal(parseUsdcToAtomic('0.002'), 2000n);
  assert.equal(parseUsdcToAtomic('25'), 25000000n);
  assert.equal(parseUsdcToAtomic('0.000001'), 1n);
  assert.equal(formatAtomicToUsdc(2000n), '0.002000');
  assert.equal(atomicUsdcToStellarStroops(2000n), 20000n);
  assert.equal(formatCentsToUsd(2500000n), '$25,000.00');
  assert.equal(formatCentsToUsd(75000n), '$750.00');
  assert.equal(ceilDiv(10n, 3n), 4n);

  // Reject floats, negatives, scientific notation, and excess decimals
  assert.throws(() => parseUsdcToAtomic(0.002), TypeError);
  assert.throws(() => parseUsdcToAtomic('-1.00'), RangeError);
  assert.throws(() => parseUsdcToAtomic('1e-6'), RangeError);
  assert.throws(() => parseUsdcToAtomic('0.0000001'), RangeError);
});

test('chain address validators enforce EVM, Solana Base58, and Stellar Ed25519 formats', () => {
  assert.equal(isValidChainAddress('base', '0x1111111111111111111111111111111111111111'), true);
  assert.equal(isValidChainAddress('incentiv', '0xAbCdEf0123456789012345678901234567890123'), true);
  assert.equal(isValidChainAddress('polygon', '0xnothex'), false);

  assert.equal(isValidChainAddress('solana', '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'), true);
  assert.equal(isValidChainAddress('solana', '0OIl_invalid_solana'), false);

  assert.equal(isValidChainAddress('stellar', 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'), true);
  assert.equal(isValidChainAddress('stellar', 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'), false);
});

test('all preset specs validate cleanly and compute exact integer commercial pricing', () => {
  const files = fs.readdirSync(PRESETS_DIR).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 4);

  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(PRESETS_DIR, file), 'utf8'));
    const res = validateClientSpec(raw);
    assert.equal(res.valid, true, `${file} failed validation: ${res.errors.join('; ')}`);
    const plan = computePricingPlan(res.normalized);
    assert.ok(BigInt(plan.setupTotalCents) > 0n);
    assert.ok(BigInt(plan.monthlyTotalCents) > 0n);
    assert.ok(BigInt(plan.unitEconomics.monthlyBreakevenCallsAtAvgPrice) > 0n);
  }
});

test('schema rejects float prices, bad addresses, duplicate routes, and reserved paths', () => {
  const flagship = JSON.parse(fs.readFileSync(path.join(PRESETS_DIR, 'multi-chain-flagship.json'), 'utf8'));

  // Float price
  const badPrice = structuredClone(flagship);
  badPrice.endpoints[0].priceUsdc = 0.002;
  assert.equal(validateClientSpec(badPrice).valid, false);

  // Reserved system path
  const badPath = structuredClone(flagship);
  badPath.endpoints[0].path = '/health';
  assert.equal(validateClientSpec(badPath).valid, false);

  // Invalid Stellar address
  const badStellar = structuredClone(flagship);
  badStellar.chains.stellar.payTo = 'INVALID_STELLAR';
  assert.equal(validateClientSpec(badStellar).valid, false);

  // Duplicate route
  const dupRoute = structuredClone(flagship);
  dupRoute.endpoints[1].method = dupRoute.endpoints[0].method;
  dupRoute.endpoints[1].path = dupRoute.endpoints[0].path;
  assert.equal(validateClientSpec(dupRoute).valid, false);
});

test('tier pricing add-ons scale deterministically across starter, growth, and institutional', () => {
  const flagship = JSON.parse(fs.readFileSync(path.join(PRESETS_DIR, 'multi-chain-flagship.json'), 'utf8'));

  const inst = computePricingPlan(validateClientSpec(flagship).normalized);
  assert.equal(inst.setupTotalUsd, '$25,000.00');
  assert.equal(inst.monthlyTotalUsd, '$5,000.00');

  const starterSpec = structuredClone(flagship);
  starterSpec.tier = 'starter';
  const starterPlan = computePricingPlan(validateClientSpec(starterSpec).normalized);
  // 4500 base + 3 extra chains (4500) + failover (2000) + mcp (1000) + userOp (2500) + cloudLlm (1500) = 16000
  assert.equal(starterPlan.setupTotalUsd, '$16,000.00');
});

test('end-to-end project generation from 5-chain flagship preset passes all generated tests and CLI checks', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'x402-factory-e2e-'));
  try {
    const outDir = path.join(tmpRoot, 'flagship-client');
    const specFile = path.join(PRESETS_DIR, 'multi-chain-flagship.json');

    // 1. CLI validate + pricing + init + generate
    const validateOut = execFileSync(process.execPath, [CLI_PATH, 'validate', '--spec', specFile], {
      encoding: 'utf8',
    });
    assert.equal(JSON.parse(validateOut).valid, true);

    const pricingOut = execFileSync(process.execPath, [CLI_PATH, 'pricing', '--spec', specFile, '--json'], {
      encoding: 'utf8',
    });
    assert.equal(JSON.parse(pricingOut).setupTotalUsd, '$25,000.00');

    const initSpecPath = path.join(tmpRoot, 'init-client.json');
    execFileSync(
      process.execPath,
      [
        CLI_PATH,
        'init',
        '--out',
        initSpecPath,
        '--slug',
        'acme-rail',
        '--name',
        'Acme Rail',
        '--domain',
        'x402.acme.example',
        '--chains',
        'base,incentiv,polygon,solana,stellar',
      ],
      { encoding: 'utf8' }
    );
    const initValidateOut = execFileSync(process.execPath, [CLI_PATH, 'validate', '--spec', initSpecPath], {
      encoding: 'utf8',
    });
    assert.equal(JSON.parse(initValidateOut).valid, true);

    // 2. Generate flagship 5-chain repo via CLI
    const genOut = execFileSync(
      process.execPath,
      [CLI_PATH, 'generate', '--spec', specFile, '--out', outDir],
      { encoding: 'utf8' }
    );
    const genJson = JSON.parse(genOut);
    assert.equal(genJson.generated, true);
    assert.deepEqual(genJson.chains, ['base', 'incentiv', 'polygon', 'solana', 'stellar']);

    // 3. Verify zero emojis in generated README & pricing doc
    const emojiRe = /[\u{1F300}-\u{1FAFF}]/u;
    const pricingDoc = fs.readFileSync(path.join(outDir, 'docs', 'DEPLOYMENT-AND-PRICING.md'), 'utf8');
    assert.equal(emojiRe.test(pricingDoc), false);

    // 4. Execute the generated repo's own test suites directly in child Node processes
    // Strip NODE_TEST_CONTEXT so nested `node --test` genuinely executes test files
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;

    const generatedOut = execFileSync(process.execPath, ['--test', 'test/generated.test.mjs'], {
      cwd: outDir,
      env: childEnv,
      encoding: 'utf8',
    });
    assert.doesNotMatch(generatedOut, /skipping running files/i);
    assert.match(generatedOut, /pass [1-9]\d*/);
    assert.match(generatedOut, /fail 0/);

    const workerOut = execFileSync(
      process.execPath,
      ['--test', 'deploy/cloudflare/failover-worker/worker.test.mjs'],
      {
        cwd: outDir,
        env: childEnv,
        encoding: 'utf8',
      }
    );
    assert.doesNotMatch(workerOut, /skipping running files/i);
    assert.match(workerOut, /pass [1-9]\d*/);
    assert.match(workerOut, /fail 0/);

    // 5. Verify --force protection when generating into non-empty dir without force
    assert.throws(() =>
      generateProject({
        spec: JSON.parse(fs.readFileSync(specFile, 'utf8')),
        outDir,
        force: false,
      })
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
