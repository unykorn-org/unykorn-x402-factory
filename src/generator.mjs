import fs from 'node:fs';
import path from 'node:path';
import { validateClientSpec } from './schema.mjs';
import { computePricingPlan } from './pricing.mjs';
import { buildServerFiles } from './templates/server-files.mjs';
import { buildMcpFiles } from './templates/mcp-files.mjs';
import { buildInfraFiles } from './templates/infra-files.mjs';

/**
 * Generates a complete, tested, non-custodial multi-chain x402 repository from a client spec.
 *
 * @param {{ spec: object, outDir: string, force?: boolean }} options
 * @returns {{ outDir: string, files: string[], pricing: object, spec: object }}
 */
export function generateProject({ spec, outDir, force = false }) {
  const { valid, errors, normalized } = validateClientSpec(spec);
  if (!valid || !normalized) {
    throw new Error('Client spec validation failed:\n- ' + errors.join('\n- '));
  }

  const targetDir = path.resolve(outDir);
  if (fs.existsSync(targetDir)) {
    const entries = fs.readdirSync(targetDir);
    if (entries.length > 0 && !force) {
      throw new Error(`Target directory "${targetDir}" is not empty. Pass --force to overwrite.`);
    }
  }

  const pricing = computePricingPlan(normalized);

  const fileMap = {
    ...buildServerFiles(normalized, pricing),
    ...(normalized.features.mcp ? buildMcpFiles(normalized) : {}),
    ...buildInfraFiles(normalized, pricing),
    'client-spec.normalized.json': JSON.stringify(normalized, null, 2),
  };

  const writtenFiles = [];
  for (const [relPath, content] of Object.entries(fileMap)) {
    const absPath = path.join(targetDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content.endsWith('\n') ? content : content + '\n', 'utf8');
    writtenFiles.push(relPath);
  }

  return {
    outDir: targetDir,
    files: writtenFiles.sort(),
    pricing,
    spec: normalized,
  };
}
