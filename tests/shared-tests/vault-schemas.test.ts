import { describe, expect, it } from 'vitest';
import {
  createCredentialRequestSchema,
  createVaultRequestSchema,
  cyberArkLookupSchema,
  cyberArkSettingsInputSchema,
  testCyberArkConnectionRequestSchema,
  updateCredentialRequestSchema,
} from '@botream/shared';

describe('CyberArk lookups', () => {
  it('needs the safe and the object, or a query', () => {
    expect(cyberArkLookupSchema.parse({ safe: 'RPA', object: 'svc' })).toEqual({ safe: 'RPA', folder: null, object: 'svc', query: null });
    expect(cyberArkLookupSchema.parse({ safe: ' RPA ', folder: '', object: 'svc' })).toEqual({ safe: 'RPA', folder: null, object: 'svc', query: null });
    expect(cyberArkLookupSchema.safeParse({ query: 'Safe=RPA;UserName=svc_rpa' }).success).toBe(true);
    expect(cyberArkLookupSchema.safeParse({ safe: 'RPA', folder: 'Root' }).success).toBe(false);
    expect(cyberArkLookupSchema.safeParse({ safe: ' ', object: ' ' }).success).toBe(false);
    expect(cyberArkLookupSchema.safeParse({}).success).toBe(false);
  });
});

describe('CyberArk vault settings', () => {
  it('fills in defaults and takes https addresses only', () => {
    expect(cyberArkSettingsInputSchema.parse({ ccpUrl: 'https://ccp.company.local', appId: 'Botream' })).toEqual({ ccpUrl: 'https://ccp.company.local', appId: 'Botream', verifyTls: true, timeoutSeconds: 30 });
    expect(cyberArkSettingsInputSchema.safeParse({ ccpUrl: 'http://ccp.company.local', appId: 'Botream' }).success).toBe(false);
    expect(cyberArkSettingsInputSchema.safeParse({ ccpUrl: 'ccp.company.local', appId: 'Botream' }).success).toBe(false);
    expect(cyberArkSettingsInputSchema.safeParse({ ccpUrl: 'https://ccp', appId: '' }).success).toBe(false);
    expect(cyberArkSettingsInputSchema.safeParse({ ccpUrl: 'https://ccp', appId: 'A', timeoutSeconds: 0 }).success).toBe(false);
    expect(cyberArkSettingsInputSchema.safeParse({ ccpUrl: 'https://ccp', appId: 'A', caCertificate: 'not a pem' }).success).toBe(false);
    expect(cyberArkSettingsInputSchema.safeParse({ ccpUrl: 'https://ccp', appId: 'A', clientCertificate: null, caCertificate: null }).success).toBe(true);
  });

  it('asks a CyberArk vault for its connection, and only a CyberArk vault', () => {
    expect(createVaultRequestSchema.parse({ name: 'V' })).toMatchObject({ type: 'botream' });
    expect(createVaultRequestSchema.safeParse({ name: 'V', type: 'cyberark' }).success).toBe(false);
    expect(createVaultRequestSchema.parse({ name: 'V', type: 'cyberark', cyberArk: { ccpUrl: 'https://ccp.local', appId: 'A' } }).cyberArk).toMatchObject({ verifyTls: true, timeoutSeconds: 30 });
    expect(createVaultRequestSchema.safeParse({ name: 'V', cyberArk: { ccpUrl: 'https://ccp.local', appId: 'A' } }).success).toBe(false);
    expect(testCyberArkConnectionRequestSchema.safeParse({ cyberArk: { ccpUrl: 'https://ccp.local', appId: 'A' }, lookup: { safe: 'RPA', object: 'svc' } }).success).toBe(true);
  });
});

describe('credentials', () => {
  it('have a password or a CyberArk lookup, not both', () => {
    expect(createCredentialRequestSchema.safeParse({ name: 'A', password: 'x' }).success).toBe(true);
    expect(createCredentialRequestSchema.safeParse({ name: 'A', cyberArk: { safe: 'RPA', object: 'svc' } }).success).toBe(true);
    expect(createCredentialRequestSchema.safeParse({ name: 'A' }).success).toBe(false);
    expect(createCredentialRequestSchema.safeParse({ name: 'A', password: 'x', cyberArk: { safe: 'RPA', object: 'svc' } }).success).toBe(false);
    expect(updateCredentialRequestSchema.safeParse({ cyberArk: { query: 'Safe=RPA' } }).success).toBe(true);
  });
});
