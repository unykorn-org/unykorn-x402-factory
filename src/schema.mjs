import { CHAIN_REGISTRY, isValidChainAddress } from './chains.mjs';
import { formatAtomicToUsdc, parseUsdcToAtomic } from './math.mjs';

export const VALID_TIERS = new Set(['starter', 'growth', 'institutional']);
export const VALID_METHODS = new Set(['GET', 'POST']);
export const VALID_MODES = new Set(['deterministic', 'proxy', 'llm']);

const RESERVED_PATHS = new Set([
  '/health',
  '/status',
  '/status.json',
  '/catalog',
  '/openapi.json',
  '/llms.txt',
  '/pricing.json',
  '/__validate',
]);

const RESERVED_PREFIXES = ['/.well-known/', '/receipts/'];

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const PATH_RE = /^\/[a-zA-Z0-9/_-]*$/;
const ENDPOINT_ID_RE = /^[a-z0-9][a-z0-9-_]{1,63}$/;

/**
 * Validates and normalizes a client specification object.
 *
 * @param {unknown} rawSpec
 * @returns {{ valid: boolean, errors: string[], normalized: object | null }}
 */
export function validateClientSpec(rawSpec) {
  const errors = [];
  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) {
    return { valid: false, errors: ['Spec must be a non-null JSON object'], normalized: null };
  }

  const slug = typeof rawSpec.slug === 'string' ? rawSpec.slug.trim() : '';
  if (!SLUG_RE.test(slug)) {
    errors.push('slug must match ^[a-z0-9][a-z0-9-]{1,40}$');
  }

  const brandName = typeof rawSpec.brandName === 'string' ? rawSpec.brandName.trim() : '';
  if (brandName.length < 2 || brandName.length > 80) {
    errors.push('brandName must be a string between 2 and 80 characters');
  }

  const operatorName = typeof rawSpec.operatorName === 'string' ? rawSpec.operatorName.trim() : '';
  if (operatorName.length < 2 || operatorName.length > 100) {
    errors.push('operatorName must be a string between 2 and 100 characters');
  }

  const domain = typeof rawSpec.domain === 'string' ? rawSpec.domain.trim().toLowerCase() : '';
  if (!HOSTNAME_RE.test(domain)) {
    errors.push('domain must be a valid hostname without scheme (e.g. "api.client.com")');
  }

  const tier = typeof rawSpec.tier === 'string' ? rawSpec.tier.trim().toLowerCase() : 'growth';
  if (!VALID_TIERS.has(tier)) {
    errors.push('tier must be one of: starter, growth, institutional');
  }

  const contactEmail = typeof rawSpec.contactEmail === 'string' ? rawSpec.contactEmail.trim() : `ops@${domain || 'example.com'}`;
  const supportUrl = typeof rawSpec.supportUrl === 'string' ? rawSpec.supportUrl.trim() : `https://${domain || 'example.com'}/status`;

  // Features
  const rawFeatures = rawSpec.features && typeof rawSpec.features === 'object' ? rawSpec.features : {};
  const features = {
    mcp: rawFeatures.mcp !== false,
    cloudflareFailover: rawFeatures.cloudflareFailover !== false,
    cloudLlm: Boolean(rawFeatures.cloudLlm),
    incentivUserOp: Boolean(rawFeatures.incentivUserOp),
    guardian: rawFeatures.guardian !== false,
    statusDashboard: rawFeatures.statusDashboard !== false,
  };

  // Chains
  const rawChains = rawSpec.chains;
  const enabledChains = {};
  if (!rawChains || typeof rawChains !== 'object' || Array.isArray(rawChains)) {
    errors.push('chains must be a non-null object keyed by chain ID');
  } else {
    for (const [chainId, cfg] of Object.entries(rawChains)) {
      if (!CHAIN_REGISTRY[chainId]) {
        errors.push(`Unsupported chain ID "${chainId}" (supported: ${Object.keys(CHAIN_REGISTRY).join(', ')})`);
        continue;
      }
      if (!cfg || typeof cfg !== 'object') {
        errors.push(`chains.${chainId} must be an object`);
        continue;
      }
      if (cfg.enabled === false) {
        continue;
      }
      const payTo = typeof cfg.payTo === 'string' ? cfg.payTo.trim() : '';
      if (!isValidChainAddress(chainId, payTo)) {
        errors.push(`chains.${chainId}.payTo "${payTo}" is invalid (${CHAIN_REGISTRY[chainId].addressFormatHint})`);
        continue;
      }
      let facilitatorUrl = CHAIN_REGISTRY[chainId].defaultFacilitator;
      if (cfg.facilitatorUrl !== undefined) {
        if (typeof cfg.facilitatorUrl !== 'string' || !/^https?:\/\/.+/.test(cfg.facilitatorUrl.trim())) {
          errors.push(`chains.${chainId}.facilitatorUrl must be a valid http(s) URL`);
        } else {
          facilitatorUrl = cfg.facilitatorUrl.trim();
        }
      }
      enabledChains[chainId] = {
        enabled: true,
        payTo,
        facilitatorUrl,
        userOpEnabled: chainId === 'incentiv' ? Boolean(cfg.userOpEnabled ?? features.incentivUserOp) : false,
      };
    }
    if (Object.keys(enabledChains).length === 0) {
      errors.push('At least one supported chain must be enabled with a valid non-custodial payTo address');
    }
  }

  if (features.incentivUserOp && !enabledChains.incentiv) {
    errors.push('features.incentivUserOp requires chains.incentiv to be enabled');
  }

  // ERC-8004 identity (optional)
  let erc8004 = null;
  if (rawSpec.erc8004 !== undefined && rawSpec.erc8004 !== null) {
    if (typeof rawSpec.erc8004 !== 'object') {
      errors.push('erc8004 must be an object when provided');
    } else {
      const chain = typeof rawSpec.erc8004.chain === 'string' ? rawSpec.erc8004.chain.trim() : 'eip155:8453';
      const agentId = String(rawSpec.erc8004.agentId ?? '').trim();
      const registry = typeof rawSpec.erc8004.registry === 'string' ? rawSpec.erc8004.registry.trim() : '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
      if (!agentId) {
        errors.push('erc8004.agentId is required when erc8004 is provided');
      }
      erc8004 = { chain, agentId, registry };
    }
  }

  // Endpoints
  const endpoints = [];
  if (!Array.isArray(rawSpec.endpoints) || rawSpec.endpoints.length === 0) {
    errors.push('endpoints must be a non-empty array');
  } else {
    const seenIds = new Set();
    const seenRoutes = new Set();
    rawSpec.endpoints.forEach((ep, idx) => {
      const prefix = `endpoints[${idx}]`;
      if (!ep || typeof ep !== 'object' || Array.isArray(ep)) {
        errors.push(`${prefix} must be an object`);
        return;
      }
      const id = typeof ep.id === 'string' ? ep.id.trim() : '';
      if (!ENDPOINT_ID_RE.test(id)) {
        errors.push(`${prefix}.id must match ^[a-z0-9][a-z0-9-_]{1,63}$`);
      } else if (seenIds.has(id)) {
        errors.push(`${prefix}.id "${id}" is duplicated`);
      }
      seenIds.add(id);

      const method = typeof ep.method === 'string' ? ep.method.trim().toUpperCase() : 'POST';
      if (!VALID_METHODS.has(method)) {
        errors.push(`${prefix}.method must be GET or POST`);
      }

      const epPath = typeof ep.path === 'string' ? ep.path.trim() : '';
      if (!PATH_RE.test(epPath) || epPath === '/') {
        errors.push(`${prefix}.path "${epPath}" must start with "/" and contain only [a-zA-Z0-9/_-]`);
      } else if (RESERVED_PATHS.has(epPath) || RESERVED_PREFIXES.some((p) => epPath.startsWith(p))) {
        errors.push(`${prefix}.path "${epPath}" collides with a reserved system route`);
      }
      const routeKey = `${method} ${epPath}`;
      if (seenRoutes.has(routeKey)) {
        errors.push(`${prefix} duplicates route "${routeKey}"`);
      }
      seenRoutes.add(routeKey);

      const title = typeof ep.title === 'string' ? ep.title.trim() : '';
      if (title.length < 2 || title.length > 100) {
        errors.push(`${prefix}.title must be 2-100 characters`);
      }

      const description = typeof ep.description === 'string' ? ep.description.trim() : '';
      if (description.length < 4 || description.length > 500) {
        errors.push(`${prefix}.description must be 4-500 characters`);
      }

      const category = typeof ep.category === 'string' && ep.category.trim() ? ep.category.trim() : 'api';
      const tags = Array.isArray(ep.tags)
        ? ep.tags.map((t) => String(t).trim()).filter(Boolean)
        : [category];

      const mode = typeof ep.mode === 'string' ? ep.mode.trim() : 'deterministic';
      if (!VALID_MODES.has(mode)) {
        errors.push(`${prefix}.mode must be deterministic, proxy, or llm`);
      }

      let priceAtomic = 0n;
      try {
        priceAtomic = parseUsdcToAtomic(ep.priceUsdc);
        if (priceAtomic <= 0n) {
          errors.push(`${prefix}.priceUsdc must be greater than 0`);
        }
      } catch (err) {
        errors.push(`${prefix}.priceUsdc: ${err.message}`);
      }

      const upstreamPath = typeof ep.upstreamPath === 'string' && ep.upstreamPath.trim() ? ep.upstreamPath.trim() : epPath;

      endpoints.push({
        id,
        method,
        path: epPath,
        title,
        description,
        category,
        tags,
        mode,
        upstreamPath,
        priceUsdc: priceAtomic > 0n ? formatAtomicToUsdc(priceAtomic) : String(ep.priceUsdc ?? ''),
        priceAtomicString: priceAtomic.toString(),
      });
    });
  }

  // Deployment
  const rawDep = rawSpec.deployment && typeof rawSpec.deployment === 'object' ? rawSpec.deployment : {};
  const port = rawDep.port === undefined ? 8402 : rawDep.port;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    errors.push('deployment.port must be an integer between 1024 and 65535');
  }
  const primaryRegion = typeof rawDep.primaryRegion === 'string' && rawDep.primaryRegion.trim() ? rawDep.primaryRegion.trim() : 'oci-iad';
  const standbyRegion = typeof rawDep.standbyRegion === 'string' && rawDep.standbyRegion.trim() ? rawDep.standbyRegion.trim() : 'aws-eu-west-1';
  const primaryOrigin = typeof rawDep.primaryOrigin === 'string' && rawDep.primaryOrigin.trim() ? rawDep.primaryOrigin.trim() : `https://origin-a.${domain || 'example.com'}`;
  const standbyOrigin = typeof rawDep.standbyOrigin === 'string' && rawDep.standbyOrigin.trim() ? rawDep.standbyOrigin.trim() : `https://origin-b.${domain || 'example.com'}`;
  const upstreamBaseUrl = typeof rawDep.upstreamBaseUrl === 'string' ? rawDep.upstreamBaseUrl.trim() : '';
  const cloudLlmUrl = typeof rawDep.cloudLlmUrl === 'string' && rawDep.cloudLlmUrl.trim()
    ? rawDep.cloudLlmUrl.trim()
    : `https://${slug || 'client'}-cloud-llm.workers.dev`;

  if (errors.length > 0) {
    return { valid: false, errors, normalized: null };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      schemaVersion: '1.0.0',
      slug,
      brandName,
      operatorName,
      domain,
      contactEmail,
      supportUrl,
      tier,
      erc8004,
      features,
      chains: enabledChains,
      endpoints,
      deployment: {
        primaryRegion,
        standbyRegion,
        primaryOrigin,
        standbyOrigin,
        port,
        upstreamBaseUrl,
        cloudLlmUrl,
      },
    },
  };
}
