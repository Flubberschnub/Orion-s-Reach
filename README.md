# Orion's Reach

Browser-based 3D grand strategy prototype inspired by Neptune's Pride.

## Run Local Single-Player

From the project folder:

```powershell
python -m http.server 8000
```

Then open [http://localhost:8000/index.html](http://localhost:8000/index.html) and choose `Local Skirmish` from the landing screen. You can also jump straight there with [http://localhost:8000/index.html?local=1](http://localhost:8000/index.html?local=1).

## Run Multiplayer

For a quick in-memory server from the project folder:

```powershell
python multiplayer_server.py
```

For persistent multiplayer with Postgres in Docker:

```powershell
Copy-Item .env.example .env
docker compose up --build -d
```

Then open [http://127.0.0.1:8765/](http://127.0.0.1:8765/) in your browser. The landing screen lets you:

- Create a new room with a room code, commander name, and player count
- Join an existing room by room code and commander name
- Drop into the original local single-player sandbox if you want an offline skirmish

Notes:

- The multiplayer server is authoritative. Clients send commands and receive snapshots over HTTP + Server-Sent Events.
- If `ORIONS_REACH_DATABASE_URL` is unset, the server runs in memory-only mode just like before.
- `docker compose up --build -d` starts both the app server and a Postgres database, so rooms, claimed empire slots, and token-based users survive server restarts.
- New multiplayer rooms start paused so everyone can join before the host begins the match.
- The first player to claim a room becomes the host for pause, speed, and new-game controls, and that host role is persisted with the room membership.
- Room size is configurable from 2 to 24 players, and total stars scale with player count.
- In Docker, the app port now binds to `127.0.0.1:8765` by default so the raw game server is not exposed to the public internet by accident.
- Postgres is no longer published on `5432`; if you need a SQL shell, use `docker compose exec db psql -U orion -d orions_reach` or the values from your `.env`.
- Refreshing the same room in the same browser reuses that room's saved multiplayer token and attempts to reclaim the same empire.
- Direct room URLs still work after a room exists, for example `http://127.0.0.1:8765/?room=alpha&name=Alice`.

## Public Deployment

For a public server, keep the base Docker stack and add the production override with Caddy:

```powershell
Copy-Item .env.example .env
docker compose -f docker-compose.yml -f docker-compose.production.yml up --build -d
```

Fill out these values in `.env` before you start:

- `POSTGRES_PASSWORD`: strong database password
- `ORIONS_REACH_ADMIN_KEY`: strong admin-console/API secret
- `ORIONS_REACH_DOMAIN`: the DNS name you point at your server, for example `orionsreach.yourdomain.com`
- `ORIONS_REACH_ACME_EMAIL`: email Caddy should use for Let's Encrypt

If your Postgres password includes URL-sensitive characters such as `@`, `:`, or `/`, set `ORIONS_REACH_DATABASE_URL` explicitly in `.env` instead of relying on the default composed connection string.

Production notes:

- `docker-compose.production.yml` adds a Caddy reverse proxy that terminates HTTPS and forwards traffic to the app container.
- Keep inbound `5432` closed. The database only needs to be reachable from the app container.
- Keep inbound `8765` closed. With the base compose file, it only binds on loopback anyway.
- Open inbound `80` and `443` on your VPS firewall or AWS security group so Caddy can serve the site and renew certificates.
- Point your domain's DNS `A` record at the server before starting Caddy, otherwise certificate provisioning will fail.
- Run the admin console over SSH on the server when possible, or pass `--admin-key` against your public HTTPS URL if you need remote admin access.

Example admin command against a public deployment:

```powershell
python admin_console.py --server https://orionsreach.yourdomain.com --admin-key your-admin-key
```

If you want to skip Caddy temporarily and expose the raw app port yourself, change `ORIONS_REACH_BIND_IP` in `.env` to `0.0.0.0` and open `8765`, but the recommended setup is to leave the app loopback-bound and put Caddy in front of it.

## Home PC With Cloudflare Tunnel

If you want to host from your home PC without exposing your home IP or opening router ports, use the Cloudflare Tunnel override:

```powershell
Copy-Item .env.example .env
docker compose -f docker-compose.yml -f docker-compose.cloudflare.yml up --build -d
```

Setup flow:

1. Add your domain to Cloudflare.
2. In the Cloudflare dashboard, create a regular remotely-managed `cloudflared` tunnel. Do not use a Quick Tunnel, because Quick Tunnels do not support Server-Sent Events and Orion's Reach uses SSE for multiplayer snapshots.
3. Copy the tunnel token into `CLOUDFLARE_TUNNEL_TOKEN` in `.env`.
4. In the tunnel's `Published applications` or `Routes` screen, create a public hostname such as `play.yourdomain.com`.
5. Set the service URL to `http://app:8765`.
6. Start the stack with `docker compose -f docker-compose.yml -f docker-compose.cloudflare.yml up --build -d`.

Notes:

- The `cloudflared` container runs alongside the app and reaches it over the internal Docker network, so you do not need router port-forwarding or inbound firewall rules for the game.
- You can leave `ORIONS_REACH_BIND_IP=127.0.0.1`, which keeps the raw app port local to your PC while Cloudflare publishes the game externally.
- The admin console should still point at `http://127.0.0.1:8765` on your own PC when possible.
- Keep `ORIONS_REACH_ADMIN_KEY` set to a strong value, since the public hostname will still proxy requests to the app's API paths.

## Admin Console

Once the multiplayer server is running, you can open the terminal admin UI from the project folder:

```powershell
python admin_console.py --server http://127.0.0.1:8765
```

The console lets you:

- Inspect all currently visible rooms, including loaded live rooms and persisted rooms from Postgres
- Switch between `Overview`, `Players`, `Settings`, and `Access` pages inside the detail pane
- Stage multiple settings or password edits locally, then save them together or cancel them before anything is applied
- View a protected room's password in the `Access` page when the server knows it, and reset it if needed
- Toggle pause, change ticks-per-hour speed, and delete rooms from memory and Postgres

Notes:

- Rooms created after this admin update store an admin-visible password for the console
- Older rooms may still show as `legacy hashed-only` until the password is reset in the console or re-captured from a future successful password-based join

Admin API safety:

- By default, admin endpoints are only available from `localhost`, which is ideal when you run the console on the same PC or on the same AWS node over SSH
- If you want to access admin endpoints remotely, set `ORIONS_REACH_ADMIN_KEY` on the server and pass the same value to `python admin_console.py --admin-key <value>`
- In Docker Compose, the app now reads `ORIONS_REACH_ADMIN_KEY` from your shell or `.env` file instead of hardcoding it in the repo
- A checked-in [.env.example](/D:/Coding Projects/Codex/Orion's Reach/.env.example) shows the expected variables; keep your real `.env` local and uncommitted

## What is included

- Responsive browser UI for desktop and mobile
- 3D galaxy renderer on a canvas
- Real-time hourly ticks with 24-hour production cycles
- Stars with Economy, Industry, Science, natural resources, warp gates, and terraforming-based upgrade discounts
- Carriers with ship transfer, direct travel, queued waypoints, and wormholes
- Seven tech tracks
- AI empires, diplomacy, tech sharing, intel board, and local save support
- Server-authoritative multiplayer rooms with configurable 2-24 player galaxy generation

## Project layout

- `src/main.js`: thin browser entrypoint and game loop bootstrap
- `src/core/`: shared runtime concerns
- `src/core/app-context.js`: mutable runtime state and UI/session context
- `src/core/config.js`: game constants and static data tables
- `src/core/feedback.js`: toast and event-log messaging helpers
- `src/core/network.js`: multiplayer join flow and client command transport
- `src/core/utils.js`: formatting, math, and small shared helpers
- `src/game/`: game-state and simulation modules
- `src/game/model.js`: world generation, persistence, selectors, and rule helpers
- `src/game/actions.js`: player-issued actions, logistics, and diplomacy commands
- `src/game/systems.js`: hourly simulation, combat, research, production, and AI behavior
- `src/render/scene.js`: 3D map rendering, camera projection, and scene drawing
- `src/ui/hud.js`: side panels, overlays, tabs, and inspector rendering
- `src/ui/start-screen.js`: landing-screen flow for hosting, joining, and local skirmish entry
- `src/input/controller.js`: DOM events, pointer controls, and action routing
- `admin_console.py`: dependency-free terminal UI for admin room inspection and control
- `multiplayer_server.py`: authoritative HTTP/SSE multiplayer server entrypoint
- `server/config.py`: server-side constants and data tables
- `server/content.py`: shared bulletin/news content loading
- `server/common.py`: math, sanitization, and message helpers
- `server/settings.py`: multiplayer room settings defaults and validation
- `server/worldgen.py`: player, star, carrier, and galaxy generation
- `server/views.py`: per-player snapshot remapping for multiplayer clients
- `server/rooms.py`: room lifecycle, memberships, and tick orchestration
- `server/persistence.py`: Postgres-backed room and user persistence
- `server/game_logic.py`: Python port of the simulation and command rules used by the server
