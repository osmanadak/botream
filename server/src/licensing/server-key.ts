import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Crockford base32 (no I, L, O, U): easy to read out and type. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * The server key of a machine: 25 characters (125 bits) of SHA-256 over its machine id, in five
 * groups. The machine id itself is never shown. Licenses are issued for this key, so a license
 * file works on this server only.
 */
export function serverKeyFor(machineId: string): string {
  const digest = createHash('sha256').update(`botream-server-key:v1:${machineId.trim().toLowerCase()}`, 'utf8').digest();
  let bits = '';
  for (const byte of digest) bits += byte.toString(2).padStart(8, '0');
  let key = '';
  for (let index = 0; index < 25; index++) key += ALPHABET[Number.parseInt(bits.slice(index * 5, index * 5 + 5), 2)];
  return key.match(/.{5}/g)!.join('-');
}

/**
 * The id Windows gives the installation (HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid, the
 * same for every user and service account), /etc/machine-id elsewhere. It changes when Windows is
 * reinstalled; a cloned virtual machine keeps it unless it is generalized (sysprep).
 */
export function readMachineId(): string {
  if (process.platform === 'win32') {
    const output = execFileSync('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { encoding: 'utf8', windowsHide: true });
    const match = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(output);
    if (!match?.[1]) throw new Error('The MachineGuid of this computer could not be read');
    return match[1];
  }
  for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      const id = readFileSync(path, 'utf8').trim();
      if (id) return id;
    } catch {
      // Try the next one.
    }
  }
  throw new Error('The machine id of this computer could not be read (/etc/machine-id)');
}

/** This server's key. */
export function currentServerKey(): string {
  return serverKeyFor(readMachineId());
}
