import { TECHS } from "./config.js";

export function distanceBetweenStars(a, b) {
  return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y) + (a.z - b.z) * (a.z - b.z));
}

export function distanceToPoint(a, point) {
  return Math.sqrt((a.x - point.x) * (a.x - point.x) + (a.y - point.y) * (a.y - point.y) + (a.z - point.z) * (a.z - point.z));
}

export function distance2d(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function sanitizeWholeNumber(value) {
  const parsed = Number(value);
  if (!isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.floor(parsed);
}

export function sanitizeResearchProgress(value) {
  const parsed = Number(value);
  if (!isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return parsed;
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x
  };
}

export function normalize(vector) {
  const magnitude = Math.sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z) || 1;
  return {
    x: vector.x / magnitude,
    y: vector.y / magnitude,
    z: vector.z / magnitude
  };
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function hexToRgba(hex, alpha) {
  const cleaned = hex.replace("#", "");
  const bigint = parseInt(cleaned, 16);
  return "rgba(" + (bigint >> 16 & 255) + ", " + (bigint >> 8 & 255) + ", " + (bigint & 255) + ", " + alpha + ")";
}

export function formatRate(value) {
  if (Math.abs(value - Math.round(value)) < 0.001) {
    return String(Math.round(value));
  }
  return value.toFixed(value >= 10 ? 1 : 2);
}

export function formatResearchProgress(value) {
  return formatRate(sanitizeResearchProgress(value));
}

export function titleCase(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatClock(hours) {
  const cycle = Math.floor(hours / 24) + 1;
  const hour = hours % 24;
  return "Cycle " + cycle + " - " + String(hour).padStart(2, "0") + ":00";
}

export function randomFromState(state) {
  const x = Math.sin(state.clockHours * 12.9898 + state.seed * 0.0001) * 43758.5453;
  return x - Math.floor(x);
}

export function seededRandom(seed) {
  let value = seed % 2147483647;
  if (value <= 0) {
    value += 2147483646;
  }
  return function rng() {
    value = value * 16807 % 2147483647;
    return (value - 1) / 2147483646;
  };
}

export function isValidTechId(techId) {
  return TECHS.some((tech) => tech.id === techId);
}
