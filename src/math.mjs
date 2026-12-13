/**
 * Integer-only BigInt financial math utilities.
 * Never uses Number() or floating-point arithmetic for monetary quantities.
 */

const USDC_DECIMALS = 6n;
const USDC_SCALE = 10n ** USDC_DECIMALS;

/**
 * Parses a decimal USDC string (e.g. "0.002", "25", "1.500000") into atomic micro-USDC (BigInt).
 * Rejects numbers/floats, scientific notation, negatives, empty strings, or > 6 fractional digits.
 *
 * @param {string} value
 * @returns {bigint}
 */
export function parseUsdcToAtomic(value) {
  if (typeof value !== 'string') {
    throw new TypeError('USDC price must be provided as a decimal string (got ' + typeof value + ')');
  }
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new RangeError('Invalid USDC decimal string: "' + value + '"');
  }
  const [wholePart, fracPart = ''] = trimmed.split('.');
  if (fracPart.length > 6) {
    throw new RangeError('USDC supports at most 6 decimal places (got "' + value + '")');
  }
  const paddedFrac = fracPart.padEnd(6, '0');
  return BigInt(wholePart) * USDC_SCALE + BigInt(paddedFrac);
}

/**
 * Formats atomic micro-USDC (BigInt) as a canonical 6-decimal USDC string.
 *
 * @param {bigint} atomic
 * @returns {string}
 */
export function formatAtomicToUsdc(atomic) {
  if (typeof atomic !== 'bigint' || atomic < 0n) {
    throw new RangeError('atomic USDC must be a non-negative BigInt');
  }
  const whole = atomic / USDC_SCALE;
  const frac = (atomic % USDC_SCALE).toString().padStart(6, '0');
  return `${whole}.${frac}`;
}

/**
 * Converts 6-decimal atomic USDC to 7-decimal Stellar stroops (exact x10 BigInt).
 *
 * @param {bigint} atomicUsdc
 * @returns {bigint}
 */
export function atomicUsdcToStellarStroops(atomicUsdc) {
  if (typeof atomicUsdc !== 'bigint' || atomicUsdc < 0n) {
    throw new RangeError('atomic USDC must be a non-negative BigInt');
  }
  return atomicUsdc * 10n;
}

/**
 * Formats USD cents (BigInt) into a canonical "$X,XXX.XX" string without floating-point math.
 *
 * @param {bigint} cents
 * @returns {string}
 */
export function formatCentsToUsd(cents) {
  if (typeof cents !== 'bigint') {
    throw new TypeError('cents must be a BigInt');
  }
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const dollars = abs / 100n;
  const remCents = (abs % 100n).toString().padStart(2, '0');
  const dollarsStr = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}$${dollarsStr}.${remCents}`;
}

/**
 * Exact BigInt ceiling division for positive integers.
 *
 * @param {bigint} numerator
 * @param {bigint} denominator
 * @returns {bigint}
 */
export function ceilDiv(numerator, denominator) {
  if (typeof numerator !== 'bigint' || typeof denominator !== 'bigint') {
    throw new TypeError('ceilDiv requires BigInt arguments');
  }
  if (denominator <= 0n) {
    throw new RangeError('denominator must be positive');
  }
  if (numerator <= 0n) {
    return 0n;
  }
  return (numerator + denominator - 1n) / denominator;
}
