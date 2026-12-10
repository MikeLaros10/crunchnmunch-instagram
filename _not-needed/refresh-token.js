#!/usr/bin/env node
/**
 * Extends the long-lived Instagram token for another 60 days.
 *
 * Run this locally roughly once a month:
 *   IG_ACCESS_TOKEN=... IG_USER_ID=... npm run refresh-token
 *
 * It prints a new token. Put that new value into the IG_ACCESS_TOKEN
 * repository secret on GitHub. The old token keeps working until it expires,
 * so there is no outage while you swap it over.
 */

import { InstagramClient } from '../src/instagram.js';

const client = new InstagramClient({
  accessToken: process.env.IG_ACCESS_TOKEN,
  userId: process.env.IG_USER_ID || 'me',
});

const result = await client.refreshToken();
const days = Math.round((result.expires_in || 0) / 86400);

console.log('\nToken refreshed.');
console.log(`Valid for a further ${days} days.\n`);
console.log('New token:\n');
console.log(result.access_token);
console.log('\nNext step: GitHub repo -> Settings -> Secrets and variables -> Actions');
console.log('-> IG_ACCESS_TOKEN -> Update secret, and paste the value above.\n');
