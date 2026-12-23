import { createLogger } from '@/core/lib/logger';
import { PRIMARY_PROVIDER_KEY, SECONDARY_PROVIDER_KEY } from './providers.js';

// ─── FAILURE CLASSIFIERS ──────────────────────────────────────────────────────

/**
 * Hard failures: gateway is unreachable or auth is completely broken.
 * Trip the circuit immediately — no retry on primary.
 */
export function isHardGatewayFailure(error) {
  const msg = (error?.message || '').toLowerCase();
  const status = error?.statusCode || error?.status || error?.response?.status;
  return (
    (status >= 500) ||
    // Our own AbortSignal.timeout fired: the provider hung, so move on to the secondary.
    error?.name === 'TimeoutError' || msg.includes('aborted due to timeout') ||
    msg.includes('econnreset') || msg.includes('enotfound') ||
    msg.includes('etimedout') || msg.includes('fetch failed') ||
    msg.includes('network error') || msg.includes('provider returned error') ||
    msg.includes('insufficient_quota') || msg.includes('requires more credits') ||
    msg.includes('invalid_api_key') || msg.includes('unauthorized') ||
    msg.includes('model_not_found') ||
    status === 401 || status === 402 || status === 403 || status === 404
  );
}

/**
 * Soft failures: recoverable in theory — try once on primary, then trip.
 */
export function isSoftGatewayFailure(error) {
  const msg = (error?.message || '').toLowerCase();
  const status = error?.statusCode || error?.status || error?.response?.status;
  return (
    status === 429 || status === 400 ||
    msg.includes('rate_limit') || msg.includes('too many requests') ||
    msg.includes('max_tokens') || msg.includes('context_length')
  );
}

/** The provider works, but not with this model. Other requests can keep using it. */
export function isModelUnavailable(error) {
  const msg = (error?.message || '').toLowerCase();
  const status = error?.statusCode || error?.status || error?.response?.status;
  return status === 404 || msg.includes('model_not_found');
}

// ─── CIRCUIT BREAKER CLASS ────────────────────────────────────────────────────

let globalTripUntil = 0;
const GLOBAL_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

export class GatewayCircuitBreaker {
  /** `shareTrips: false` keeps a failure inside this request, for optional work that must not affect others. */
  constructor({ shareTrips = true } = {}) {
    this.shareTrips = shareTrips;
    this.primary = PRIMARY_PROVIDER_KEY;
    this.secondary = SECONDARY_PROVIDER_KEY;
    this.tripped = Date.now() < globalTripUntil;
    this.tripReason = this.tripped ? "Global Cooldown (Previous Failure)" : null;
    this._softFailCount = {}; // track soft fail retries per provider
  }

  /** Call this when a hard failure occurs — trips immediately. */
  tripOnHardFailure(providerKey, reason, error = null) {
    if (!this.tripped && providerKey === this.primary) {
      this._doTrip(`[Hard] ${reason}`, !isModelUnavailable(error));
    }
  }

  /**
   * Call this when a soft failure occurs.
   * Returns true if the circuit was tripped (caller should switch provider).
   * Returns false if caller should retry on primary once more.
   */
  recordSoftFailure(providerKey, reason) {
    if (this.tripped || providerKey !== this.primary) return false;
    this._softFailCount[providerKey] = (this._softFailCount[providerKey] || 0) + 1;
    if (this._softFailCount[providerKey] >= 2) {
      this._doTrip(`[Soft×2] ${reason}`);
      return true;
    }
    return false; // first soft fail — let caller retry on primary
  }

  /** Active provider key for this session. */
  get activeProviderKey() {
    return this.tripped ? this.secondary : this.primary;
  }

  tripOnRateLimit(providerKey, reason) {
    this.tripped = true;
    this.tripReason = `[RateLimit-FailFast] ${reason}`;
  }

  _doTrip(reason, affectsEveryone = true) {
    const logger = createLogger({ client: 'circuit-breaker' });
    this.tripped = true;
    this.tripReason = reason;
    const shared = this.shareTrips && affectsEveryone;
    if (shared) globalTripUntil = Date.now() + GLOBAL_COOLDOWN_MS;
    logger.warn(`[CircuitBreaker] ⚡ TRIPPED: ${this.primary} → ${this.secondary}. Reason: ${reason} (${shared ? 'Global Cooldown: 5m' : 'this request only'})`);
  }
}
