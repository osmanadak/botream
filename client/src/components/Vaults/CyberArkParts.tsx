import { Alert, Tag } from 'antd';
import type { CertificateInfo, CyberArkErrorKind, CyberArkLookup, CyberArkTestResult } from '@botream/shared';
import { t } from '@/i18n';
import { formatDuration } from '@/utils/format';

/** The CyberArk badge of vault lists and headers. */
export function CyberArkTag() {
  return (
    <Tag bordered={false} color="geekblue" style={{ marginInlineEnd: 0 }}>
      CyberArk
    </Tag>
  );
}

function errorTitle(kind: CyberArkErrorKind | null): string {
  switch (kind) {
    case 'notFound':
      return t('CyberArk has no such account');
    case 'ambiguous':
      return t('Several CyberArk accounts match');
    case 'application':
      return t('CyberArk did not accept the Application ID');
    case 'authentication':
      return t('CyberArk refused this Botream server');
    case 'certificate':
      return t('Client certificate problem');
    case 'tls':
      return t('The certificate of the provider is not trusted');
    case 'timeout':
      return t('No answer in time');
    case 'unreachable':
      return t('The Central Credential Provider cannot be reached');
    case 'response':
      return t('This address is not a Central Credential Provider');
    default:
      return t('CyberArk returned an error');
  }
}

/** The outcome of a connection or credential test: the username on success, never the password. */
export function CyberArkTestResultAlert({ result }: { result: CyberArkTestResult }) {
  if (result.ok) {
    return (
      <Alert
        type="success"
        showIcon
        message={result.username ? t('OK: CyberArk returned the account of user {username}', { username: result.username }) : t('OK: CyberArk returned the account')}
        description={t('The password was read in {duration} and not shown or kept.', { duration: formatDuration(result.durationMs) })}
      />
    );
  }
  return <Alert type="error" showIcon message={errorTitle(result.errorKind)} description={result.message} />;
}

/** "CN=svc-botream · expires 12 Oct 2027", with an Expired tag when it is. */
export function CertificateSummary({ certificate }: { certificate: CertificateInfo }) {
  const expires = certificate.expiresAt ? new Date(certificate.expiresAt) : null;
  const expired = expires !== null && expires.getTime() < Date.now();
  return (
    <span>
      {certificate.subject}
      {expires && <span style={{ opacity: 0.7 }}> · {t('expires {date}', { date: expires.toLocaleDateString() })}</span>}
      {expired && (
        <Tag color="red" bordered={false} style={{ marginInlineStart: 8 }}>
          {t('Expired')}
        </Tag>
      )}
    </span>
  );
}

/** "Safe RPA · Object svc_rpa" or the query, for credential lists. */
export function describeLookup(lookup: CyberArkLookup): string {
  if (lookup.query) return lookup.query;
  return [
    t('Safe {name}', { name: lookup.safe ?? '' }),
    ...(lookup.folder ? [t('Folder {name}', { name: lookup.folder })] : []),
    t('Object {name}', { name: lookup.object ?? '' }),
  ].join(' · ');
}

/** A file's bytes as base64 (for the PFX upload). */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/** A certificate file as PEM: PEM files as they are, DER (.cer) converted. */
export async function certificateFileToPem(file: Blob): Promise<string> {
  const text = await file.text();
  if (text.includes('-----BEGIN CERTIFICATE-----')) return text.trim();
  const base64 = await fileToBase64(file);
  return `-----BEGIN CERTIFICATE-----\n${base64.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END CERTIFICATE-----`;
}
