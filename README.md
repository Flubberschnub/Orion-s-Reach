# Orion's Reach

Browser-based 3D grand strategy prototype inspired by Neptune's Pride.

## Run Local Single-Player

From the project folder:

```powershell
python -m http.server 8000
```

Then open [http://localhost:8000/index.html](http://localhost:8000/index.html).

## Run Multiplayer

From the project folder:

```powershell
python multiplayer_server.py
```

Then open the same room from multiple browser windows or machines on your network, for example:

- Host / Empire 1: [http://127.0.0.1:8765/?room=alpha&name=Alice&empire=1](http://127.0.0.1:8765/?room=alpha&name=Alice&empire=1)
- Empire 2: [http://127.0.0.1:8765/?room=alpha&name=Bob&empire=2](http://127.0.0.1:8765/?room=alpha&name=Bob&empire=2)
- Empire 3: [http://127.0.0.1:8765/?room=alpha&name=Cara&empire=3](http://127.0.0.1:8765/?room=alpha&name=Cara&empire=3)
- Empire 4: [http://127.0.0.1:8765/?room=alpha&name=Devin&empire=4](http://127.0.0.1:8765/?room=alpha&name=Devin&empire=4)

Notes:

- The first player to join a room becomes the host for pause, speed, and new-game controls.
- The Python server is authoritative. Clients send commands and receive snapshots over HTTP + Server-Sent Events.
- By default the server listens on `0.0.0.0:8765`, so other machines on your LAN can connect if you replace `127.0.0.1` with the host machine's LAN IP.
- If you omit `empire`, the server assigns the first free empire slot.
- Refreshing the same room in the same browser reuses that room's saved multiplayer token and attempts to reclaim the same empire.

## What is included

- Responsive browser UI for desktop and mobile
- 3D galaxy renderer on a canvas
- Real-time hourly ticks with 24-hour production cycles
- Stars with Economy, Industry, Science, natural resources, warp gates, and terraforming-based upgrade discounts
- Carriers with ship transfer, direct travel, queued waypoints, and wormholes
- Seven tech tracks
- AI empires, diplomacy, tech sharing, intel board, and local save support
- Server-authoritative multiplayer rooms for up to four connected human empires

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
- `src/input/controller.js`: DOM events, pointer controls, and action routing
- `multiplayer_server.py`: authoritative HTTP/SSE multiplayer server entrypoint
- `server/game_logic.py`: Python port of the simulation and command rules used by the server
