import { existsSync } from 'node:fs';
import { generateSigningKey, saveSigningKey } from './connect.ts';

/*
 * Make the connected app's signing key: the private half stays in the file
 * (mode 600), the public half goes into the manifest the service serves.
 *
 *   node --experimental-strip-types src/setup-key.ts .notifier-key.json
 */
const path = process.argv[2] ?? '.notifier-key.json';
if (existsSync(path)) {
  console.error(`${path} already exists: keep it, or move it away to make a new key (and the manifest's key changes with it)`);
  process.exit(1);
}
const kid = `notifier-${new Date().toISOString().slice(0, 7)}`;
const { pem } = generateSigningKey(kid);
saveSigningKey(path, kid, pem);
console.log(`wrote ${path} (kid ${kid})`);
