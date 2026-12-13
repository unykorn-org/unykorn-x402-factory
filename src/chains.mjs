/**
 * Canonical verified mainnet configuration & address validators for all 5 supported x402 rails.
 */

export const CHAIN_REGISTRY = Object.freeze({
  base: Object.freeze({
    id: 'base',
    name: 'Base Mainnet',
    kind: 'evm',
    network: 'eip155:8453',
    chainId: 8453,
    symbol: 'USDC',
    decimals: 6,
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    schemes: ['exact'],
    defaultFacilitator: 'https://x402.org/facilitator',
    explorer: 'https://basescan.org',
    addressFormatHint: '0x followed by 40 hex characters',
  }),
  incentiv: Object.freeze({
    id: 'incentiv',
    name: 'Incentiv Mainnet',
    kind: 'evm',
    network: 'eip155:24101',
    chainId: 24101,
    symbol: 'USDC',
    decimals: 6,
    asset: '0x16e43840d8D79896A389a3De85aB0B0210C05685',
    rpc: 'https://rpc.incentiv.io',
    bundler: 'https://bundler.incentiv.io',
    schemes: ['incentiv-eoa-tx', 'incentiv-userop'],
    defaultFacilitator: 'https://x402.incentiv.io',
    explorer: 'https://explorer.incentiv.io',
    accountAbstraction: Object.freeze({
      entryPoint: '0x3eC61c5633BBD7Afa9144C6610930489736a72d4',
      factory: '0xfED842F3C1d054361A840AE863C0b72db5CB2a32',
      paymaster: '0x43000f785EB43BcB4961C5c70276eD00e088972c',
    }),
    addressFormatHint: '0x followed by 40 hex characters',
  }),
  polygon: Object.freeze({
    id: 'polygon',
    name: 'Polygon PoS Mainnet',
    kind: 'evm',
    network: 'eip155:137',
    chainId: 137,
    symbol: 'USDC',
    decimals: 6,
    asset: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
    schemes: ['exact'],
    defaultFacilitator: 'https://x402.org/facilitator',
    explorer: 'https://polygonscan.com',
    addressFormatHint: '0x followed by 40 hex characters',
  }),
  solana: Object.freeze({
    id: 'solana',
    name: 'Solana Mainnet-Beta',
    kind: 'solana',
    network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    symbol: 'USDC',
    decimals: 6,
    asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    schemes: ['exact'],
    defaultFacilitator: 'https://x402.org/facilitator',
    explorer: 'https://solscan.io',
    addressFormatHint: 'Base58 public key (32-44 chars, no 0/O/I/l)',
  }),
  stellar: Object.freeze({
    id: 'stellar',
    name: 'Stellar Public Network',
    kind: 'stellar',
    network: 'stellar:pubnet',
    symbol: 'USDC',
    decimals: 7,
    asset: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    assetCode: 'USDC',
    assetIssuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    horizonUrl: 'https://horizon.stellar.org',
    schemes: ['stellar-pay-first'],
    defaultFacilitator: 'https://horizon.stellar.org',
    explorer: 'https://stellar.expert/explorer/public',
    addressFormatHint: 'Stellar Ed25519 public key starting with G (56 Base32 chars)',
  }),
});

export const SUPPORTED_CHAIN_IDS = Object.freeze(Object.keys(CHAIN_REGISTRY));

const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const STELLAR_ADDRESS_RE = /^G[A-Z2-7]{55}$/;

/**
 * Validates a non-custodial payTo address for a given chain ID.
 *
 * @param {string} chainId
 * @param {string} address
 * @returns {boolean}
 */
export function isValidChainAddress(chainId, address) {
  const chain = CHAIN_REGISTRY[chainId];
  if (!chain || typeof address !== 'string') {
    return false;
  }
  const trimmed = address.trim();
  if (chain.kind === 'evm') {
    return EVM_ADDRESS_RE.test(trimmed);
  }
  if (chain.kind === 'solana') {
    return SOLANA_ADDRESS_RE.test(trimmed);
  }
  if (chain.kind === 'stellar') {
    return STELLAR_ADDRESS_RE.test(trimmed);
  }
  return false;
}
