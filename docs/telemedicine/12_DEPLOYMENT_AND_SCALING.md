# 12 — Deployment and Scaling

## 1. Stage 1 — Local PC development (current decision)
Compose project `telemed-dev` (new file `deploy/telemed/docker-compose.local.yml`, additive; existing compose files untouched):
- `livekit` (official image, dev config), `livekit-redis` (dedicated). Optional `livekit-webhook-forwarder` not needed: LiveKit calls `http://host.docker.internal:3000/api/telemed/livekit/webhook`.
- App stack keeps using existing `pranidoctor-postgres`, `pranidoctor-redis`, `pranidoctor-minio`.
- Ports on the PC: API 3000, web 3001 (existing), LiveKit 7880/7881/UDP, realtime 3002 (new, if run separately).
- Real-phone testing over Wi-Fi with the PC's LAN IP; Windows Firewall rules documented in the runbook; Android debug flavor allows cleartext. Fake EPS adapter for all payments; EPS sandbox only after credentials are provided and only against `sandboxpgapi`.
- Exit criteria to go live are in doc 13 and doc 14 (Phase 9).

## 2. Stage 2 — Production deployment
**Main platform** (existing VPS): add `realtime` service (ws) and worker queues; nginx gets a `/realtime` location with WebSocket upgrade headers and long read timeout; `deploy/nginx` example updated; compose prod adds the realtime service bound to localhost.
**LiveKit** (new, separate host): `deploy/livekit/` with `docker-compose.yml`, `livekit.yaml`, `Caddyfile` (or nginx), `.env.example`, `README`; subdomains `rtc.<domain>` and `turn.<domain>`; firewall script; key generation done on the host; webhook URL -> `https://api.<domain>/api/telemed/livekit/webhook` with the shared API key.
**Main API env additions**: `LIVEKIT_URL` (wss), `LIVEKIT_API_KEY/SECRET`, `TELEMED_*` toggles, `EPS_*` (sandbox/live URLs, merchant/store ids, username, password, hash key), `REALTIME_*`.
**Feature flags** per module (`TELEMED_ENABLED`, `TELEMED_CALLS_ENABLED`, `TELEMED_PAYMENTS_LIVE`) so each piece can be switched off without redeploying.

## 3. Scaling path
| Component | Scale lever |
|---|---|
| LiveKit | add nodes with the same Redis; DNS/LB in front of signalling; SFU is bandwidth-bound; separate Egress hosts when recording arrives; regional nodes if needed |
| TURN | LiveKit built-in at first; dedicated coturn / dedicated TURN hosts when metrics justify |
| Realtime gateway | stateless nodes behind nginx/LB, Redis pub/sub fan-out, sticky not required |
| API | existing horizontal approach; telemed routes stateless |
| Worker | scale BullMQ workers per queue |
| Postgres | indexes designed in doc 09; read replica later for admin analytics; partition `Message`/`VideoCallEvent` by time if volume demands |
| Redis | separate instances: app Redis vs LiveKit Redis; Sentinel/managed later |
Target: 100 concurrent calls (200 participants, 480p) initially; no hardware sized until the Phase 6/9 benchmark; design supports hundreds/thousands by adding LiveKit nodes and gateway nodes without code redesign.

## 4. Health checks and monitoring
Compose healthchecks for LiveKit and Redis; API `/ready` extended with LiveKit reachability (server-API ping) and EPS config presence (non-blocking); Prometheus: LiveKit metrics endpoint, API counters (calls started/failed, token issued, webhook failures, messages/sec, ws connections, moderation actions, payment verify results, reconcile mismatches); Alert rules appended to `deploy/monitoring/prometheus-alerts.yml` (separate file section). Synthetic probe: scheduled test call between two bot identities (later).

## 5. Backup and disaster recovery
Postgres: existing backup scripts, PITR if available; MinIO: bucket versioning/mirror; LiveKit host: stateless — configuration in git, keys in a secret store (re-creatable; rotating keys requires API env update); documented RPO/RTO targets agreed with owner; restore drill before go-live; ledger tables included in every backup tier.

## 6. Security of the deployment
LiveKit host: firewall allow-list, SSH keys only, unattended security updates, Docker non-root where possible, Redis private; API->LiveKit server API over HTTPS; webhook endpoint IP/secret protection; secrets never in compose files committed to git; separate keys for staging and production.

## 7. Rollout and rollback
Blue/green is not required; feature flags + additive migrations make rollback = disable flags. Staging VPS (optional but recommended) for a full dress rehearsal before production. LiveKit upgrade policy: pin image tags, test upgrade in staging, drain by stopping new room creation.

## 8. Cost/capacity items needing owner input
VPS provider/region for LiveKit (and bandwidth quota — video SFU traffic is the main cost driver), domain for `rtc.`/`turn.`, TLS (Let's Encrypt), monitoring destination.
