# YT Intelligence V2

Separate staging build based on the original Oracle source snapshot. No YouTube Data API credential, OAuth login, private feed or browser profile is needed. The reader opens a public YouTube live chat in headless Chromium. Firebase push is optional and disabled by default.

## Start an isolated instance

Use Node 22 and Docker with Compose v2 on a machine with Docker access. Run from the extracted project directory.

1. Run `node setup.mjs admin@your-domain.example` with your own email. This refuses to overwrite an existing .env. Store the generated SEED_ADMIN_PASSWORD in your password manager. Protect .env. The first start creates the account only if the user table is empty.
2. Run `docker compose up -d --build`. The new project uses its own network and volumes. Never set COMPOSE_PROJECT_NAME to an existing project. No existing reverse proxy configuration is required. Only localhost port 8443 is published.
3. For a remote host forward port 8443 with `ssh -L 8443:127.0.0.1:8443 user@host`. The default Caddy configuration uses a local CA. Obtain the public CA certificate with `docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./yt-v2-root.crt`. Verify and trust it in a dedicated browser profile, or configure a dedicated hostname with a trusted TLS certificate and the matching PUBLIC_ORIGIN before public use.
4. Open https://localhost:8443, sign in, and add a currently live public video with chat enabled. Start with one stream. Change Settings and MAX_CONCURRENT_STREAMS together to change the four-reader default. Capture operates on the Docker host even after closing the dashboard.
5. Use `docker compose ps` and `docker compose logs --tail 80 worker` for operations. Use `docker compose stop` to stop and `docker compose up -d` to resume. Keep the volumes. Back up PostgreSQL and the Redis journal before changes.

## Operations

- API liveness is /api/health. Monitor /api/health/capture independently from the host. A 503 can mean a missing heartbeat, a stream waiting for recovery, stale reads, or a delayed or failed batch. No configured stream is a valid idle state.
- One supervisor reconciles database state every three seconds. It uses renewable 60-second claims, retries transient errors with jitter up to about five minutes, and keeps a stable stream ID. Explicit end stops the reader. Pause retries suspends the stream until resumed. No automatic switch to a different video.
- Recent sessions show possible coverage gaps including planned interruptions. Quiet means a recent page read and no recent stored message. It is not proof the source is delivering new data. Check pending and failed batches too.
- Redis persists the observation queue to its dedicated volume with appendfsync always. A single writer retries each failed batch up to 100 attempts at 15-second intervals. Investigate disk, database availability and logs first. After fixing the cause, run `docker compose exec worker node replay.cjs` to retry up to 50 failed batches per invocation. IDs are unique within the stream. A replay will not resend notifications for committed rows.
- If backlog reaches 10,000 batches, Redis exhausts memory or the source is inaccessible, capture can pause and miss messages. Already committed chat remains in PostgreSQL. This is a single host design. The queue cannot recover observations never received or messages that vanished while the host was down. A browser can also see filtered chat when the live filter is unavailable.
- A channel ID is accepted only from an author channel link. Names without IDs are provisional per stream. Two speakers with the same name in one stream may still be grouped. CSS changes, ambiguous timestamps and missing DOM IDs can affect accuracy. Review retention settings before use. The inherited initial message retention is 365 days. Generated export files require manual deletion.
- To enable optional notifications only, fill the Firebase web variables in .env and provide secrets/firebase-service-account.json. Launch with `docker compose -f compose.yaml -f compose.push.yaml up -d`. No Firebase credentials are included. Delivery is best effort.
- Before any cutover, run an isolated live trial for at least seven days. Compare observed chat with stored messages, check recovery after a controlled restart and database interruption, and measure lag during exports. Back up and rehearse restoring eligible history separately. Do not point this project at the original production database.

## Build scope

Existing dashboard, authentication, search and export foundations are retained. The new supervisor, journal, session indicators, health endpoint, export process and migration ship here. This is a source release. The Docker stack, database migration, browser capture and long-duration operation have not been exercised together. No production cutover is included.
