import { app } from "../core/app-context.js";
import { HUMAN_PLAYER_ID } from "../core/config.js";
import {
  carrierRouteWorldPoints,
  carrierWorldPosition,
  getCarrier,
  getPlayer,
  getStar,
  hyperspaceRange,
  isCarrierVisible,
  isDarkGalaxyActive,
  scanningRange,
  scanFootprintPoints,
  scanningRangeForSource,
  starToPoint,
  totalDefendingShipsAtStar
} from "../game/model.js";
import {
  cross,
  dot,
  normalize
} from "../core/utils.js";

export function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  app.dom.canvas.width = Math.floor(window.innerWidth * dpr);
  app.dom.canvas.height = Math.floor(window.innerHeight * dpr);
  app.dom.canvas.style.width = window.innerWidth + "px";
  app.dom.canvas.style.height = window.innerHeight + "px";
  app.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  app.ui.dirty = true;
}

export function buildBackgroundStars() {
  const colors = ["rgba(255,255,255,0.95)", "rgba(154,214,255,0.7)", "rgba(255,238,206,0.6)"];
  for (let index = 0; index < 240; index += 1) {
    app.ui.backgroundStars.push({
      x: Math.random(),
      y: Math.random(),
      radius: Math.random() * 1.8 + 0.4,
      alpha: Math.random() * 0.65 + 0.14,
      color: colors[Math.floor(Math.random() * colors.length)]
    });
  }
}

export function renderScene() {
  const ctx = app.ctx;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  drawBackground(ctx);
  app.ui.hitTargets = [];
  const camera = cameraState();
  drawGalaxyRings(ctx, camera);
  drawTerrainRegions(ctx, camera);
  drawWormholes(ctx, camera);
  drawRoutes(ctx, camera);
  drawStars(ctx, camera);
  drawCarriers(ctx, camera);
  drawSelectionHints(ctx, camera);
}

export function centerCurrentSelection() {
  if (!app.state.selection) {
    return;
  }
  if (app.state.selection.type === "star") {
    centerOnWorld(getStar(app.state, app.state.selection.id));
  } else {
    centerOnWorld(carrierWorldPosition(app.state, getCarrier(app.state, app.state.selection.id)));
  }
}

export function centerOnWorld(point) {
  app.ui.camera.target.x = point.x;
  app.ui.camera.target.y = point.y;
  app.ui.camera.target.z = point.z;
}

export function cameraState() {
  const camera = app.ui.camera;
  const cp = Math.cos(camera.pitch);
  const eye = {
    x: camera.target.x + camera.distance * cp * Math.cos(camera.yaw),
    y: camera.target.y + camera.distance * Math.sin(camera.pitch),
    z: camera.target.z + camera.distance * cp * Math.sin(camera.yaw)
  };
  const forward = normalize({
    x: camera.target.x - eye.x,
    y: camera.target.y - eye.y,
    z: camera.target.z - eye.z
  });
  const right = normalize(cross(forward, { x: 0, y: 1, z: 0 }));
  const up = normalize(cross(right, forward));
  return {
    eye,
    forward,
    right,
    up,
    focal: Math.min(window.innerWidth, window.innerHeight) * 0.9
  };
}

export function projectPoint(camera, point) {
  const relative = {
    x: point.x - camera.eye.x,
    y: point.y - camera.eye.y,
    z: point.z - camera.eye.z
  };
  const x = dot(relative, camera.right);
  const y = dot(relative, camera.up);
  const z = dot(relative, camera.forward);
  if (z <= 8) {
    return null;
  }
  const scale = camera.focal / z;
  return {
    x: window.innerWidth / 2 + x * scale,
    y: window.innerHeight / 2 - y * scale,
    depth: z,
    scale
  };
}

function projectStar(camera, star) {
  return projectPoint(camera, { x: star.x, y: star.y, z: star.z });
}

function drawBackground(ctx) {
  const gradient = ctx.createRadialGradient(window.innerWidth * 0.5, window.innerHeight * 0.3, 20, window.innerWidth * 0.5, window.innerHeight * 0.3, window.innerWidth * 0.8);
  gradient.addColorStop(0, "rgba(18, 52, 80, 0.14)");
  gradient.addColorStop(1, "rgba(4, 8, 18, 0.02)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
  app.ui.backgroundStars.forEach((star) => {
    ctx.fillStyle = star.color;
    ctx.globalAlpha = star.alpha;
    ctx.beginPath();
    ctx.arc(star.x * window.innerWidth, star.y * window.innerHeight, star.radius, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
}

function terrainStyle(regionType) {
  if (regionType === 'warp_current') {
    return {
      fill: 'rgba(54, 214, 255, 0.10)',
      stroke: 'rgba(121, 229, 255, 0.38)',
      label: 'rgba(226, 252, 255, 0.84)',
      lineDash: [10, 8]
    };
  }
  if (regionType === 'sparse_void') {
    return {
      fill: 'rgba(114, 129, 164, 0.08)',
      stroke: 'rgba(206, 220, 247, 0.28)',
      label: 'rgba(241, 246, 255, 0.80)',
      lineDash: [4, 10]
    };
  }
  return {
    fill: 'rgba(102, 100, 255, 0.10)',
    stroke: 'rgba(174, 182, 255, 0.36)',
    label: 'rgba(239, 241, 255, 0.86)',
    lineDash: []
  };
}

function projectTerrainOutline(camera, region) {
  const points = [];
  const angle = Number(region.angle) || 0;
  const cosAngle = Math.cos(angle);
  const sinAngle = Math.sin(angle);
  const sampleCount = 44;
  for (let index = 0; index <= sampleCount; index += 1) {
    const theta = index / sampleCount * Math.PI * 2;
    const localX = Math.cos(theta) * region.radiusX;
    const localZ = Math.sin(theta) * region.radiusZ;
    const projected = projectPoint(camera, {
      x: region.x + localX * cosAngle - localZ * sinAngle,
      y: region.y || 0,
      z: region.z + localX * sinAngle + localZ * cosAngle
    });
    if (projected) {
      points.push(projected);
    }
  }
  return points;
}

function drawTerrainRegions(ctx, camera) {
  const regions = Array.isArray(app.state.terrainRegions) ? app.state.terrainRegions : [];
  regions.forEach((region) => {
    const outline = projectTerrainOutline(camera, region);
    if (outline.length < 12) {
      return;
    }
    const style = terrainStyle(region.type);
    ctx.save();
    ctx.fillStyle = style.fill;
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = 1.5;
    ctx.shadowBlur = 8;
    ctx.shadowColor = style.stroke;
    if (style.lineDash && style.lineDash.length) {
      ctx.setLineDash(style.lineDash);
    }
    ctx.beginPath();
    ctx.moveTo(outline[0].x, outline[0].y);
    for (let index = 1; index < outline.length; index += 1) {
      ctx.lineTo(outline[index].x, outline[index].y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const center = projectPoint(camera, { x: region.x, y: region.y || 0, z: region.z });
    if (center && app.ui.camera.distance < 1380) {
      ctx.fillStyle = style.label;
      ctx.font = "12px 'Segoe UI'";
      ctx.shadowBlur = 10;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.fillText(region.label || 'Terrain', center.x, center.y - 10);
    }
    ctx.restore();
  });
}

function drawGalaxyRings(ctx, camera) {
  if (isDarkGalaxyActive(app.state)) {
    return;
  }
  [280, 480, 700].forEach((radius) => {
    drawProjectedCircle(ctx, camera, { x: 0, y: 0, z: 0 }, radius, "rgba(106, 190, 255, 0.08)");
  });
}

function drawWormholes(ctx, camera) {
  const darkGalaxyActive = isDarkGalaxyActive(app.state);
  app.state.wormholes.forEach((link) => {
    if (darkGalaxyActive && (!app.state.visibility[link.a] || !app.state.visibility[link.b])) {
      return;
    }
    const from = projectStar(camera, getStar(app.state, link.a));
    const to = projectStar(camera, getStar(app.state, link.b));
    if (!from || !to) {
      return;
    }
    ctx.save();
    ctx.strokeStyle = "rgba(158, 247, 211, 0.24)";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
  });
}

function drawRoutes(ctx, camera) {
  const darkGalaxyActive = isDarkGalaxyActive(app.state);
  app.state.carriers.forEach((carrier) => {
    const visible = carrier.ownerId === HUMAN_PLAYER_ID || isCarrierVisible(app.state, carrier);
    if (darkGalaxyActive && !visible) {
      return;
    }
    const points = carrierRouteWorldPoints(app.state, carrier).map((point) => projectPoint(camera, point)).filter(Boolean);
    if (points.length < 2) {
      return;
    }
    ctx.save();
    ctx.strokeStyle = getPlayer(app.state, carrier.ownerId).accent;
    ctx.globalAlpha = carrier.ownerId === HUMAN_PLAYER_ID ? 0.7 : 0.24;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
      ctx.lineTo(points[index].x, points[index].y);
    }
    ctx.stroke();
    ctx.restore();
  });
}

function drawStars(ctx, camera) {
  const darkGalaxyActive = isDarkGalaxyActive(app.state);
  const visibleStars = app.state.stars
    .map((star) => ({ star, projected: projectStar(camera, star) }))
    .filter((entry) => !!entry.projected)
    .sort((first, second) => second.projected.depth - first.projected.depth);

  visibleStars.forEach((entry) => {
    const star = entry.star;
    const projected = entry.projected;
    const visible = !!app.state.visibility[star.id];
    if (darkGalaxyActive && !visible) {
      return;
    }
    const owner = star.ownerId !== null ? getPlayer(app.state, star.ownerId) : null;
    const color = owner ? owner.color : "#90a2b7";
    const localStrength = totalDefendingShipsAtStar(app.state, star);
    const radius = Math.max(4, 5 + projected.scale * 0.42 + (star.homeworld ? 1.2 : 0));
    const selected = isSelected("star", star.id);
    const showMeter = visible && (selected || app.ui.camera.distance < 980);
    const showLabel = visible && (selected || app.ui.camera.distance < 1120);

    ctx.save();
    ctx.globalAlpha = visible ? 1 : 0.18;
    ctx.shadowBlur = 18;
    ctx.shadowColor = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(projected.x, projected.y, radius, 0, Math.PI * 2);
    ctx.fill();

    if (star.gate && visible) {
      ctx.strokeStyle = "rgba(255, 207, 138, 0.88)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(projected.x, projected.y, radius + 3, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (selected) {
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(projected.x, projected.y, radius + 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (showMeter) {
      drawStarStrengthMeter(ctx, projected.x, projected.y + radius + 7, localStrength, color);
    }

    if (showLabel) {
      ctx.fillStyle = "rgba(238, 247, 255, 0.92)";
      ctx.font = "12px 'Segoe UI'";
      ctx.fillText(star.name + " - " + localStrength, projected.x + radius + 8, projected.y - 8);
    }

    ctx.restore();
    if (visible) {
      app.ui.hitTargets.push({ type: "star", id: star.id, x: projected.x, y: projected.y, radius: radius + 9, depth: projected.depth });
    }
  });
}

function drawStarStrengthMeter(ctx, x, y, ships, color) {
  const pips = Math.max(1, Math.min(10, Math.ceil(Math.max(ships, 1) / 10)));
  const width = pips * 5 + (pips - 1) * 3;
  for (let index = 0; index < pips; index += 1) {
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.84;
    ctx.fillRect(x - width / 2 + index * 8, y, 5, 3);
  }
  ctx.globalAlpha = 1;
}

function drawCarriers(ctx, camera) {
  const darkGalaxyActive = isDarkGalaxyActive(app.state);
  const entries = app.state.carriers
    .map((carrier) => ({ carrier, projected: projectPoint(camera, carrierWorldPosition(app.state, carrier)) }))
    .filter((entry) => !!entry.projected)
    .sort((first, second) => second.projected.depth - first.projected.depth);

  entries.forEach((entry) => {
    const carrier = entry.carrier;
    const projected = entry.projected;
    const owner = getPlayer(app.state, carrier.ownerId);
    const size = 6 + Math.min(6, carrier.ships * 0.3);
    const visible = carrier.ownerId === HUMAN_PLAYER_ID || isCarrierVisible(app.state, carrier);
    if (darkGalaxyActive && !visible) {
      return;
    }

    ctx.save();
    ctx.globalAlpha = visible ? 0.96 : 0.14;
    ctx.translate(projected.x, projected.y);
    ctx.rotate(carrierFacingAngle(camera, carrier, projected));
    ctx.fillStyle = owner.color;
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * 0.78, size * 0.8);
    ctx.lineTo(0, size * 0.35);
    ctx.lineTo(-size * 0.78, size * 0.8);
    ctx.closePath();
    ctx.fill();
    if (isSelected("carrier", carrier.id)) {
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();

    if (visible && carrier.transit && app.ui.camera.distance < 1180) {
      ctx.save();
      ctx.fillStyle = "rgba(238, 247, 255, 0.94)";
      ctx.font = "12px 'Segoe UI'";
      ctx.textAlign = "left";
      ctx.fillText(String(carrier.ships), projected.x + size + 6, projected.y - size - 2);
      ctx.restore();
    }

    if (visible) {
      app.ui.hitTargets.push({ type: "carrier", id: carrier.id, x: projected.x, y: projected.y, radius: size + 8, depth: projected.depth });
    }
  });
}

function carrierFacingAngle(camera, carrier, projected) {
  if (!carrier.transit) {
    return 0;
  }

  const destination = projectPoint(camera, starToPoint(getStar(app.state, carrier.transit.toStarId)));
  if (!destination) {
    return 0;
  }

  return Math.atan2(destination.y - projected.y, destination.x - projected.x) + Math.PI / 2;
}

function drawSelectionHints(ctx, camera) {
  if (!app.state.selection) {
    return;
  }
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  if (app.state.selection.type === "star") {
    const star = getStar(app.state, app.state.selection.id);
    const owner = star && star.ownerId !== null ? getPlayer(app.state, star.ownerId) : human;
    const rawScanRange = scanningRange(owner);
    const terrainScanRange = scanningRangeForSource(app.state, owner, star);
    const scanFootprint = scanFootprintPoints(app.state, owner, star);
    const scanModified = scanFootprint.some((point) => Math.abs(Math.hypot(point.x - star.x, point.z - star.z) - rawScanRange) > 4);
    if (scanModified) {
      drawProjectedCircle(ctx, camera, star, rawScanRange, "rgba(124, 217, 255, 0.16)", 1.2, 0, [5, 7]);
    }
    drawProjectedLoop(ctx, camera, scanFootprint, "rgba(124, 217, 255, 0.48)", 2.1, 12, [10, 6]);
    if (!scanModified && Math.abs(terrainScanRange - rawScanRange) > 2) {
      drawProjectedCircle(ctx, camera, star, terrainScanRange, "rgba(124, 217, 255, 0.48)", 2.1, 12, [10, 6]);
    }
    drawProjectedCircle(ctx, camera, star, hyperspaceRange(owner), "rgba(158, 247, 211, 0.52)", 2.4, 14, []);
  } else {
    const carrier = getCarrier(app.state, app.state.selection.id);
    if (carrier && carrier.dockedStarId !== null) {
      drawProjectedCircle(
        ctx,
        camera,
        getStar(app.state, carrier.dockedStarId),
        hyperspaceRange(getPlayer(app.state, carrier.ownerId)),
        "rgba(255, 207, 138, 0.58)",
        2.3,
        12,
        [8, 5]
      );
    }
  }
}

function drawProjectedLoop(ctx, camera, points, strokeStyle, lineWidth, shadowBlur, lineDash) {
  if (!Array.isArray(points) || points.length < 3) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth || 1;
  ctx.shadowBlur = shadowBlur || 0;
  ctx.shadowColor = strokeStyle;
  if (lineDash && lineDash.length) {
    ctx.setLineDash(lineDash);
  }
  ctx.beginPath();
  let started = false;
  for (let index = 0; index < points.length; index += 1) {
    const projected = projectPoint(camera, points[index]);
    if (!projected) {
      started = false;
      continue;
    }
    if (!started) {
      ctx.moveTo(projected.x, projected.y);
      started = true;
    } else {
      ctx.lineTo(projected.x, projected.y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawProjectedCircle(ctx, camera, center, radius, strokeStyle, lineWidth, shadowBlur, lineDash) {
  const points = [];
  for (let index = 0; index <= 48; index += 1) {
    const angle = index / 48 * Math.PI * 2;
    points.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y,
      z: center.z + Math.sin(angle) * radius
    });
  }
  drawProjectedLoop(ctx, camera, points, strokeStyle, lineWidth, shadowBlur, lineDash);
}

function isSelected(type, id) {
  return !!app.state.selection && app.state.selection.type === type && app.state.selection.id === id;
}
