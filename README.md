# unykorn-x402-factory

Turnkey cookie-cutter generator by **UnyKorn LLC** that transforms a single declarative JSON client spec (`client-spec.json`) into a production-ready, non-custodial multi-chain **x402 v2 API gateway**, **stdio MCP server**, **ERC-8004 + A2A discovery hub**, **Cloudflare active-active failover worker**, and **commercial pricing brief** in seconds.

## Supported Mainnet Settlement Rails

| Chain | CAIP-2 Network | Asset | Settlement Schemes |
| --- | --- | --- | --- |
| **Base** | `eip155:8453` | USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) | `exact` |
| **Incentiv** | `eip155:24101` | USDC (`0x16e43840d8D79896A389a3De85aB0B0210C05685`) | `incentiv-eoa-tx`, `incentiv-userop` (USDC paymaster) |
| **Polygon** | `eip155:137` | USDC (`0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359`) | `exact` |
| **Solana** | `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` | USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) | `exact` |
| **Stellar** | `stellar:pubnet` | USDC (`GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`) | `stellar-pay-first` (7-decimal stroops + memo) |

## Architectural Invariants

- **Rails, Not Vaults:** Strictly non-custodial software. Payments settle directly to client-specified per-chain `payTo` addresses. Zero omnibus custody or private-key storage.
- **Integer-Only Financial Math:** 100% `BigInt` micro-USDC (`10^6`), Stellar stroops (`10^7`), USD cents, and commercial unit-economics calculations. Zero floating-point arithmetic.
- **Safe Multi-Cloud Failover:** Safe discovery `GET` endpoints cache for 60s at Cloudflare Edge and fail over automatically from primary (e.g. Oracle `oci-iad`) to standby (e.g. AWS `aws-eu-west-1`). Paid `POST` / payment-signature requests strictly enforce no-replay protection to prevent double charges.
- **Institutional UI Standard:** Generated `/status` page ships with Refractive Alabaster Liquid Glass (light-first) and Obsidian Vault dark mode toggle, zero emojis, and zero mocked telemetry.

## 60-Second Client Launch Workflow

### 1. Create a client spec (or start from a preset in `presets/`)

```bash
node bin/unykorn-x402-factory.mjs init \
  --out ./acme-spec.json \
  --slug acme-rwa \
  --name "Acme RWA Oracle" \
  --domain x402.acme-rwa.com \
  --tier institutional \
  --chains base,incentiv,polygon,solana,stellar
```

### 2. Validate schema & inspect built-in commercial pricing

```bash
node bin/unykorn-x402-factory.mjs validate --spec ./presets/multi-chain-flagship.json
node bin/unykorn-x402-factory.mjs pricing --spec ./presets/multi-chain-flagship.json
```

### 3. Generate the complete standalone repository

```bash
node bin/unykorn-x402-factory.mjs generate \
  --spec ./presets/multi-chain-flagship.json \
  --out ../acme-x402-rail
```

### 4. Verify the generated repo

```bash
cd ../acme-x402-rail
npm test
```

## Commercial Pricing Tiers Built In

| Tier | One-Time Setup | Monthly SRE & Failover | Included Allowance |
| --- | --- | --- | --- |
| `starter` | `$4,500.00` | `$750.00/mo` | Up to 25 endpoints, 2 chains |
| `growth` | `$12,500.00` | `$2,500.00/mo` | Up to 100 endpoints, 4 chains, MCP + Edge Failover |
| `institutional` | `$25,000.00` | `$5,000.00/mo` | Up to 500 endpoints, all 5 chains, Incentiv UserOp, Cloud LLM, MCP + Failover |

Every generated repository includes `pricing.json` and `docs/DEPLOYMENT-AND-PRICING.md` with exact `BigInt` break-even call counts and line-item pricing.

## Factory Verification

```bash
npm run validate:presets
npm test
```
