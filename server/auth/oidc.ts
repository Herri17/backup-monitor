// OIDC login (authorization code flow with PKCE, state and nonce) via
// openid-client. Discovery runs lazily and is retried, so a provider that is
// down at start does not keep the monitor from starting.

import * as client from 'openid-client';
import type { OidcConfig } from '../config.ts';
import { log } from '../log.ts';

export interface OidcPending {
  state: string;
  nonce: string;
  verifier: string;
  /** expiry, unix seconds */
  exp: number;
}

export interface OidcIdentity {
  user: string;
  groups: string[];
}

export class OidcError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface OidcOptions {
  /** Tests only: allow http:// issuers. */
  allowInsecure?: boolean;
}

export class Oidc {
  private config: client.Configuration | undefined;
  private discovering: Promise<client.Configuration> | undefined;
  readonly cfg: OidcConfig;
  private readonly opts: OidcOptions;

  constructor(cfg: OidcConfig, opts: OidcOptions = {}) {
    this.cfg = cfg;
    this.opts = opts;
  }

  private async discover(): Promise<client.Configuration> {
    if (this.config) return this.config;
    this.discovering ??= client
      .discovery(
        new URL(this.cfg.issuer),
        this.cfg.clientId,
        this.cfg.clientSecret,
        undefined,
        this.opts.allowInsecure ? { execute: [client.allowInsecureRequests] } : undefined,
      )
      .then((c) => (this.config = c))
      .finally(() => (this.discovering = undefined));
    return this.discovering;
  }

  /** URL of the provider's login page plus the values to keep until the callback. */
  async start(now: number): Promise<{ url: URL; pending: OidcPending }> {
    let config: client.Configuration;
    try {
      config = await this.discover();
    } catch (e) {
      log.error('OIDC-Discovery fehlgeschlagen', { issuer: this.cfg.issuer, error: String(e) });
      throw new OidcError('provider', 'Der Anmeldedienst ist nicht erreichbar.');
    }
    const verifier = client.randomPKCECodeVerifier();
    const pending: OidcPending = { state: client.randomState(), nonce: client.randomNonce(), verifier, exp: now + 600 };
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.cfg.redirectUri,
      scope: this.cfg.scopes,
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state: pending.state,
      nonce: pending.nonce,
    });
    return { url, pending };
  }

  /** Validates the callback (state, nonce, PKCE, ID token) and returns who logged in. */
  async finish(callbackUrl: URL, pending: OidcPending): Promise<OidcIdentity> {
    const config = await this.discover();
    let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>;
    try {
      tokens = await client.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: pending.verifier,
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      });
    } catch (e) {
      log.warn('OIDC-Anmeldung abgelehnt', { error: e instanceof Error ? e.message : String(e) });
      throw new OidcError('rejected', 'Die Anmeldung wurde nicht bestätigt.');
    }
    const claims: Record<string, unknown> = { ...tokens.claims() };
    const sub = claims.sub as string;
    // Groups or user name not in the ID token: ask the userinfo endpoint.
    if ((claims[this.cfg.groupsClaim] === undefined || claims[this.cfg.usernameClaim] === undefined) && tokens.access_token) {
      try {
        Object.assign(claims, await client.fetchUserInfo(config, tokens.access_token, sub), { sub });
      } catch (e) {
        log.debug('OIDC-Userinfo nicht abrufbar', { error: String(e) });
      }
    }
    const name = claims[this.cfg.usernameClaim];
    const user = typeof name === 'string' && name ? name : sub;
    const raw = claims[this.cfg.groupsClaim];
    const groups = Array.isArray(raw) ? raw.filter((g): g is string => typeof g === 'string') : typeof raw === 'string' ? [raw] : [];
    return { user: user.slice(0, 120), groups };
  }

  allowed(groups: string[]): boolean {
    return this.cfg.allowedGroups.length === 0 || groups.some((g) => this.cfg.allowedGroups.includes(g));
  }

  isAdmin(groups: string[]): boolean {
    return this.cfg.adminGroups.length === 0 || groups.some((g) => this.cfg.adminGroups.includes(g));
  }
}
