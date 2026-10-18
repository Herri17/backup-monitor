// TLS with certificate pinning, the way PVE pins its PBS storages: the chain is
// not validated, instead the leaf certificate must match the configured
// SHA-256 fingerprint exactly. Without a fingerprint the system CAs are used.

import type { TLSSocket } from 'node:tls';
import { Agent, buildConnector } from 'undici';

export class FingerprintMismatchError extends Error {
  constructor(expected: string, actual: string | undefined) {
    super(`Zertifikat passt nicht zum hinterlegten Fingerprint (erwartet ${expected.slice(0, 11)}…, erhalten ${actual ? actual.slice(0, 11) + '…' : 'keins'})`);
    this.name = 'FingerprintMismatchError';
  }
}

export function createAgent(fingerprint: string | undefined, timeoutMs: number): Agent {
  if (!fingerprint) {
    return new Agent({ connect: { timeout: timeoutMs }, headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
  }
  const connector = buildConnector({ rejectUnauthorized: false, timeout: timeoutMs, maxCachedSessions: 0 });
  return new Agent({
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
    connect(options, callback) {
      connector(options, (err, socket) => {
        if (err || !socket) {
          callback(err ?? new Error('Verbindung fehlgeschlagen'), null);
          return;
        }
        const actual = (socket as TLSSocket).getPeerCertificate?.()?.fingerprint256;
        if (actual?.toUpperCase() !== fingerprint) {
          socket.destroy();
          callback(new FingerprintMismatchError(fingerprint, actual), null);
          return;
        }
        callback(null, socket);
      });
    },
  });
}
