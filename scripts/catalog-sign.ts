/**
 * Make a signing key for a catalog, and sign one, for anyone running a catalog
 * of their own (docs/developers/catalog.md). Instances verify with the public
 * half the operator pins on /platform/apps; the private half never leaves the
 * machine that signs.
 *
 *   npx tsx scripts/catalog-sign.ts keygen <kid> <private-key.pem>
 *       writes the private key (PKCS#8 PEM, mode 600) and prints the public
 *       key to pin: { kid, ed25519_spki_b64 }
 *
 *   npx tsx scripts/catalog-sign.ts sign <catalog.json> <private-key.pem> <kid>
 *       checks the catalog against lumilex.catalog/1 and writes
 *       <catalog.json>.sig: { kid, sig }, Ed25519 over the file's exact bytes.
 *       Publish both files side by side; change nothing in the catalog after.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseCatalog } from '@/lib/apps/catalog';

function usage(): never {
  console.error('usage: catalog-sign.ts keygen <kid> <private-key.pem> | sign <catalog.json> <private-key.pem> <kid>');
  process.exit(2);
}

const [cmd, a, b, c] = process.argv.slice(2);

if (cmd === 'keygen') {
  if (!a || !b) usage();
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(b, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({ kid: a, ed25519_spki_b64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }, null, 2));
} else if (cmd === 'sign') {
  if (!a || !b || !c) usage();
  const bytes = readFileSync(a);
  const parsed = parseCatalog(JSON.parse(bytes.toString('utf8')));
  if (!parsed.ok) {
    for (const p of parsed.problems) console.error(`/${p.path.join('/')}: ${p.message}`);
    process.exit(1);
  }
  const key = createPrivateKey(readFileSync(b));
  if (createPublicKey(key).asymmetricKeyType !== 'ed25519') {
    console.error('the key is not an Ed25519 private key');
    process.exit(1);
  }
  writeFileSync(`${a}.sig`, JSON.stringify({ kid: c, sig: sign(null, bytes, key).toString('base64') }));
  console.log(`wrote ${a}.sig (sequence ${parsed.catalog.sequence}, expires ${parsed.catalog.expires_at})`);
} else {
  usage();
}
