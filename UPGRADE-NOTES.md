# ScoreOracle upgrade

## Run
Install Bun, run `bun install`, then `bun run dev`. Run tests with `bun run test -- --maxWorkers=2`.

## Configuration
Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to your own Cloud project public configuration. Server functions need SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY. Apply the included migration to a new database and enable anonymous authentication. No private credentials are included. API-Football keys are entered in Settings and kept only in session memory.

## Added
Four tabs, normalized score ensemble, xG/xGA blending, context, persistent local history and private cloud sync, CSV backup, comparison, image sharing, cached real fixtures, theme/language preferences.

## Limitations
Live API calls need a valid API-Football key and suitable plan; they have not been verified with a real key. Bivariate model is explicitly a signed-dependence approximation. Offline shell must be verified after publishing; previews intentionally do not register a service worker. The result-fetch server function is included but not yet connected to a History button. Team stats endpoint does not supply xG, injuries or shots, so none are fabricated. Private anonymous accounts are tied to the browser and not recoverable across devices.

Workspace credits ran out before full production PWA and live-provider verification.
