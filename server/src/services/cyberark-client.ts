import { X509Certificate } from 'node:crypto';
import https from 'node:https';
import { createSecureContext } from 'node:tls';
import type { CertificateInfo, CyberArkErrorKind, CyberArkLookup } from '@botream/shared';

/** What the server needs to call a Central Credential Provider (decrypted vault settings). */
export interface CyberArkConnection {
  ccpUrl: string;
  appId: string;
  verifyTls: boolean;
  timeoutSeconds: number;
  connectionTimeout: number | null;
  /** PFX (base64) with its password, sent when the provider asks for a client certificate. */
  clientCertificate: { pfxBase64: string; password: string } | null;
  /** PEM of the CA (or the CCP's own certificate) to trust besides the usual roots. */
  caCertificate: string | null;
}

/** An account as CCP returns it; the password stays in memory only as long as the caller needs it. */
export interface CyberArkAccount {
  username: string | null;
  password: string;
}

/** A failed retrieval. The message is safe to show and log: it never contains a secret. */
export class CyberArkError extends Error {
  constructor(
    public readonly kind: CyberArkErrorKind,
    message: string,
    /** CyberArk's error code (e.g. APPAP004E), when it sent one. */
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'CyberArkError';
  }
}

const ACCOUNTS_PATH = '/AIMWebService/api/Accounts';
const MAX_BODY_BYTES = 1024 * 1024;

const SERVER_CERTIFICATE_ERRORS = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_UNTRUSTED',
  'CERT_SIGNATURE_FAILURE',
  'CERT_REJECTED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** The Accounts address with the query: AppID, then Query or Safe/Folder/Object. */
export function accountsUrl(connection: Pick<CyberArkConnection, 'ccpUrl' | 'appId' | 'connectionTimeout'>, lookup: CyberArkLookup, reason?: string): URL {
  const base = connection.ccpUrl.trim().replace(/\/+$/, '');
  const url = new URL(base.toLowerCase().endsWith(ACCOUNTS_PATH.toLowerCase()) ? base : `${base}${ACCOUNTS_PATH}`);
  url.search = '';
  url.searchParams.set('AppID', connection.appId);
  if (lookup.query) {
    url.searchParams.set('Query', lookup.query);
  } else {
    if (lookup.safe) url.searchParams.set('Safe', lookup.safe);
    if (lookup.folder) url.searchParams.set('Folder', lookup.folder);
    if (lookup.object) url.searchParams.set('Object', lookup.object);
  }
  if (connection.connectionTimeout) url.searchParams.set('ConnectionTimeout', String(connection.connectionTimeout));
  if (reason) url.searchParams.set('Reason', reason.slice(0, 200));
  return url;
}

/** "safe RPA, object svc_rpa" or "query Safe=RPA;UserName=svc_rpa" (names only, for messages). */
export function describeLookup(lookup: CyberArkLookup): string {
  if (lookup.query) return `query '${lookup.query}'`;
  return [`safe '${lookup.safe ?? ''}'`, ...(lookup.folder ? [`folder '${lookup.folder}'`] : []), `object '${lookup.object ?? ''}'`].join(', ');
}

/**
 * Fetches an account's password from the Central Credential Provider:
 * GET {ccpUrl}/AIMWebService/api/Accounts?AppID=…&Safe=…&Folder=…&Object=… (or &Query=…), with
 * the client certificate when one is configured. Nothing is cached: every call asks CyberArk.
 */
export async function fetchCyberArkAccount(connection: CyberArkConnection, lookup: CyberArkLookup, reason?: string): Promise<CyberArkAccount> {
  const url = accountsUrl(connection, lookup, reason);
  const { status, body } = await get(url, connection);
  const json = parseJson(body);

  if (status === 200) {
    const content = json && typeof json === 'object' ? (json as Record<string, unknown>).Content : undefined;
    if (typeof content !== 'string') throw new CyberArkError('response', `The answer of ${url.host} is not a CyberArk account (no Content). Check the address.`);
    const userName = (json as Record<string, unknown>).UserName;
    return { password: content, username: typeof userName === 'string' && userName !== '' ? userName : null };
  }
  throw ccpError(status, json, connection, lookup, url);
}

/** Subject, issuer and expiry of a PFX; throws a `certificate` error for a wrong password or file. */
export function describePfx(pfxBase64: string, password: string): CertificateInfo {
  let der: Buffer | null | undefined;
  try {
    const context = createSecureContext({ pfx: Buffer.from(pfxBase64, 'base64'), passphrase: password });
    // Node keeps the certificate on its native context; reading it is best effort.
    der = (context as unknown as { context?: { getCertificate?: () => Buffer | null } }).context?.getCertificate?.();
  } catch {
    throw new CyberArkError('certificate', 'The client certificate cannot be opened: wrong password, or not a PFX (.pfx/.p12) file with its private key');
  }
  if (!der) return { subject: 'certificate installed', issuer: null, expiresAt: null };
  try {
    return info(new X509Certificate(der));
  } catch {
    return { subject: 'certificate installed', issuer: null, expiresAt: null };
  }
}

/** Subject, issuer and expiry of the first certificate of a PEM; throws a `certificate` error. */
export function describePem(pem: string): CertificateInfo {
  try {
    return info(new X509Certificate(pem));
  } catch {
    throw new CyberArkError('certificate', 'The CA certificate cannot be read: paste a certificate in PEM format (-----BEGIN CERTIFICATE-----)');
  }
}

function info(certificate: X509Certificate): CertificateInfo {
  const oneLine = (name: string) => name.split(/\r?\n/).filter(Boolean).join(', ');
  const expires = new Date(certificate.validTo);
  return { subject: oneLine(certificate.subject), issuer: oneLine(certificate.issuer) || null, expiresAt: Number.isNaN(expires.getTime()) ? null : expires.toISOString() };
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function get(url: URL, connection: CyberArkConnection): Promise<{ status: number; body: string }> {
  const timeoutMs = connection.timeoutSeconds * 1000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: CyberArkError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    let request: ReturnType<typeof https.request>;
    try {
      request = https.request(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        agent: false,
        rejectUnauthorized: connection.verifyTls,
        ...(connection.caCertificate ? { ca: connection.caCertificate } : {}),
        ...(connection.clientCertificate ? { pfx: Buffer.from(connection.clientCertificate.pfxBase64, 'base64'), passphrase: connection.clientCertificate.password } : {}),
      });
    } catch {
      // Building the TLS context failed: the PFX or its password.
      reject(new CyberArkError('certificate', 'The client certificate cannot be opened: wrong password, or not a PFX (.pfx/.p12) file with its private key'));
      return;
    }

    const timer = setTimeout(() => {
      fail(new CyberArkError('timeout', `The Central Credential Provider at ${url.host} did not answer within ${connection.timeoutSeconds} seconds`));
      request.destroy();
    }, timeoutMs);

    request.on('response', (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          fail(new CyberArkError('response', `The answer of ${url.host} is too large for a CyberArk account. Check the address.`));
          request.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
      });
      response.on('error', (error) => fail(networkError(error, url, connection)));
    });
    request.on('error', (error) => fail(networkError(error, url, connection)));
    request.end();
  });
}

function networkError(error: Error, url: URL, connection: CyberArkConnection): CyberArkError {
  const code = (error as NodeJS.ErrnoException).code ?? '';
  if (SERVER_CERTIFICATE_ERRORS.has(code)) {
    return new CyberArkError(
      'tls',
      `The TLS certificate of ${url.host} is not trusted (${code}). Add the CA certificate of your organization to the vault, or turn off TLS verification only for testing.`,
    );
  }
  if (/^ERR_SSL_.*(CERTIFICATE_REQUIRED|BAD_CERTIFICATE|UNKNOWN_CA|CERTIFICATE_UNKNOWN|ACCESS_DENIED|HANDSHAKE_FAILURE|DECRYPT_ERROR)/.test(code)) {
    return new CyberArkError(
      'certificate',
      connection.clientCertificate
        ? `${url.host} refused the client certificate (${code}). Check that CyberArk trusts it and that it is the one set for the application.`
        : `${url.host} requires a client certificate (${code}). Add the certificate set for the application to the vault.`,
    );
  }
  if (/^ERR_SSL_|^EPROTO$/.test(code)) {
    return new CyberArkError('tls', `The secure connection to ${url.host} failed (${code}).`);
  }
  if (code === 'ECONNRESET' && !connection.clientCertificate) {
    return new CyberArkError('certificate', `${url.host} closed the connection (${code}); it may require a client certificate. Add the certificate set for the application to the vault.`);
  }
  if (code === 'ETIMEDOUT') {
    return new CyberArkError('timeout', `The Central Credential Provider at ${url.host} did not answer within ${connection.timeoutSeconds} seconds`);
  }
  return new CyberArkError('unreachable', `Cannot reach the Central Credential Provider at ${url.host}${code ? ` (${code})` : ''}. Check the address and that this server can connect to it.`);
}

/**
 * CCP answers errors as `{ "ErrorCode": "APPAP004E", "ErrorMsg": "…" }`. Codes and messages are
 * read together (codes differ a little between CyberArk versions).
 */
function ccpError(status: number, json: unknown, connection: CyberArkConnection, lookup: CyberArkLookup, url: URL): CyberArkError {
  const record = json && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  const code = typeof record?.ErrorCode === 'string' ? record.ErrorCode.trim().slice(0, 30) : null;
  const ccpMessage = typeof record?.ErrorMsg === 'string' ? record.ErrorMsg.replace(/\s+/g, ' ').trim().slice(0, 300) : null;
  const detail = code || ccpMessage ? ` CyberArk: ${[code, ccpMessage].filter(Boolean).join(' ')}` : '';
  const what = describeLookup(lookup);
  const message = (ccpMessage ?? '').toLowerCase();

  if (!record || (!code && !ccpMessage)) {
    if (status === 401 || status === 403) {
      return new CyberArkError(
        'authentication',
        `${url.host} refused the request (HTTP ${status}). Check the application's allowed machines (this Botream server) and, if the web service requires one, the client certificate.`,
      );
    }
    return new CyberArkError('response', `The answer of ${url.host} is not a CyberArk CCP answer (HTTP ${status}). Check the address (${ACCOUNTS_PATH} is added to it).`);
  }

  const upper = code?.toUpperCase() ?? '';
  if (upper === 'APPAP004E') return new CyberArkError('notFound', `CyberArk found no account for ${what}.${detail}`, code);
  if (upper === 'APPAP227E' || upper === 'APPAP229E' || /too many|more than one|multiple/.test(message)) {
    return new CyberArkError('ambiguous', `Several CyberArk accounts match ${what}; make the lookup more specific.${detail}`, code);
  }
  if (/application|app ?id/.test(message) && /not found|not exist|not defined|unknown|not authori[sz]ed|not allowed|disabled|suspended|invalid/.test(message) && !/password object/.test(message)) {
    return new CyberArkError(
      'application',
      `CyberArk refused the Application ID '${connection.appId}': it does not exist, is disabled, or may not use this account (its provider user must be a member of the safe).${detail}`,
      code,
    );
  }
  if (/not found|does not exist|no .*match/.test(message)) {
    return new CyberArkError('notFound', `CyberArk found no account for ${what}.${detail}`, code);
  }
  if (status === 401 || status === 403 || /authenticat|allowed machine|address|certificate|not authori[sz]ed|access denied|permission/.test(message)) {
    return new CyberArkError(
      'authentication',
      `CyberArk did not accept this Botream server for Application ID '${connection.appId}'. Check the application's allowed machines (this server's address), its certificate authentication and the safe permissions of its provider user.${detail}`,
      code,
    );
  }
  return new CyberArkError('other', `CyberArk could not return the password for ${what} (HTTP ${status}).${detail}`, code);
}
