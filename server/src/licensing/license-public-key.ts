/**
 * Public key that verifies Botream license files (ECDSA P-256, SubjectPublicKeyInfo PEM).
 *
 * Licenses are signed with the matching private key by the Botream License Generator
 * (tools/Botream.LicenseGenerator), which keeps it per Windows user in
 * %LOCALAPPDATA%\Botream License Generator (DPAPI). The private key is never in this repository.
 *
 * To replace it (new signing key): in the generator choose Key → Show public key… (or run
 * `Botream-License-Generator.exe --public-key`), paste the PEM below and rebuild the server.
 * Licenses signed with the old key stop being accepted by servers built with the new one.
 */
export const LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE38wS2v30ehOsgy1KWwsgwLqnHVBb
qMtAkkR5HUf+SuPNFcKOQViUGIh/bRosLzQyQU3BbfzjbPn+/MBrGadd9Q==
-----END PUBLIC KEY-----
`;
