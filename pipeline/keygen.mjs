// Makes an ed25519 key pair for signing packs. Writes the private key (PKCS#8
// PEM) to the given file and prints the public key, base64, for the app.
// Usage: node pipeline/keygen.mjs signing.key

import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) throw new Error('usage: keygen.mjs <private key file>');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
// The raw key is the last 32 bytes of its SPKI encoding.
const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
console.log(raw.toString('base64'));
