// Playwright globalSetup for every e2e config. Runs after the servers start and before any test. It stops the run when a
// port answers with another server's identity (see scripts/e2e-ports.mjs).
import { verifyE2EIdentity } from './e2e-ports.mjs';

export default async function globalSetup() {
  await verifyE2EIdentity();
}
