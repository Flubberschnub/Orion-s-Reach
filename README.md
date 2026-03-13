# Orion's Reach

Browser-based 3D grand strategy prototype inspired by Neptune's Pride.

## Run

From the project folder:

```powershell
python -m http.server 8000
```

Then open [http://localhost:8000/index.html](http://localhost:8000/index.html).

## What is included

- Responsive browser UI for desktop and mobile
- 3D galaxy renderer on a canvas
- Real-time hourly ticks with 24-hour production cycles
- Stars with Economy, Industry, Science, natural resources, warp gates, and terraforming-based upgrade discounts
- Carriers with ship transfer, direct travel, queued waypoints, and wormholes
- Seven tech tracks
- AI empires, diplomacy, tech sharing, intel board, and local save support

## Project layout

- `src/main.js`: thin browser entrypoint and game loop bootstrap
- `src/core/`: shared runtime concerns
- `src/core/app-context.js`: mutable runtime state and UI/session context
- `src/core/config.js`: game constants and static data tables
- `src/core/feedback.js`: toast and event-log messaging helpers
- `src/core/utils.js`: formatting, math, and small shared helpers
- `src/game/`: game-state and simulation modules
- `src/game/model.js`: world generation, persistence, selectors, and rule helpers
- `src/game/actions.js`: player-issued actions, logistics, and diplomacy commands
- `src/game/systems.js`: hourly simulation, combat, research, production, and AI behavior
- `src/render/scene.js`: 3D map rendering, camera projection, and scene drawing
- `src/ui/hud.js`: side panels, overlays, tabs, and inspector rendering
- `src/input/controller.js`: DOM events, pointer controls, and action routing