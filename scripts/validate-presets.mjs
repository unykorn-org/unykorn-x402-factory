import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateClientSpec } from '../src/schema.mjs';
import { computePricingPlan } from '../src/pricing.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const presetsDir = path.resolve(__dirname, '../presets');

const files = fs.readdirSync(presetsDir).filter((f) => f.endsWith('.json')).sort();
let hasError = false;

for (const file of files) {
  const fullPath = path.join(presetsDir, file);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const { valid, errors, normalized } = validateClientSpec(raw);
  if (!valid || !normalized) {
    console.error(`FAIL ${file}: ${errors.join('; ')}`);
    hasError = true;
    continue;
  }
  const pricing = computePricingPlan(normalized);
  console.log(
    `OK ${file} | slug=${normalized.slug} | tier=${pricing.tier} | chains=${pricing.unitEconomics.chainCount} | endpoints=${pricing.unitEconomics.endpointCount} | setup=${pricing.setupTotalUsd} | monthly=${pricing.monthlyTotalUsd}/mo`
  );
}

if (hasError) {
  process.exitCode = 1;
}
