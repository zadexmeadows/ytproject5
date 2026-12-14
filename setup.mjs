import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const email = process.argv[2];
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  throw Error('Run node setup.mjs your@email.example');
const secret = () => randomBytes(32).toString('hex');
const file = readFileSync('.env.example', 'utf8')
  .replace(/^POSTGRES_PASSWORD=$/m, 'POSTGRES_PASSWORD=' + secret())
  .replace(/^SESSION_SECRET=$/m, 'SESSION_SECRET=' + secret())
  .replace(/^SEED_ADMIN_EMAIL=$/m, 'SEED_ADMIN_EMAIL=' + email)
  .replace(/^SEED_ADMIN_PASSWORD=$/m, 'SEED_ADMIN_PASSWORD=' + secret());
writeFileSync('.env', file, { mode: 0o600, flag: 'wx' });
console.log('Created .env. Store the generated SEED_ADMIN_PASSWORD securely before launching.');
