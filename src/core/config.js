export const STORAGE_KEY = "orions-reach-save-v1";
export const REAL_MS_PER_GAME_HOUR = 60 * 60 * 1000;
export const PRODUCTION_CYCLE_HOURS = 24;
export const AI_INTERVAL_HOURS = 6;
export const AUTOSAVE_HOURS = 12;
export const HUMAN_PLAYER_ID = 0;

export const TECHS = [
  { id: "weapons", name: "Weapons", description: "Increases combat damage dealt by every firing ship." },
  { id: "propulsion", name: "Propulsion", description: "Extends hyperspace range and speeds up warp-gate travel between gated stars." },
  { id: "scanning", name: "Scanning", description: "Expands sensor range around stars and moving carriers." },
  { id: "terraforming", name: "Terraforming", description: "Reduces infrastructure upgrade costs across your empire." },
  { id: "experimentation", name: "Experimentation", description: "Improves research generated across your empire every tick." },
  { id: "banking", name: "Banking", description: "Improves credits earned by every point of Economy." },
  { id: "manufacturing", name: "Manufacturing", description: "Improves ship output from Industry." }
];

export const STAR_NAMES = [
  "Aegir", "Alecto", "Astraeus", "Brizo", "Callirrhoe", "Carina", "Chione", "Cetus",
  "Delphin", "Dione", "Electra", "Erebus", "Euanthe", "Galatea", "Halcyon", "Helios",
  "Hyperion", "Ianthe", "Iris", "Janus", "Kairos", "Leucothea", "Lynx", "Merope",
  "Nereid", "Notus", "Nyx", "Ocyrhoe", "Orpheus", "Pallas", "Pelagia", "Pharos",
  "Rhea", "Selene", "Sirona", "Talassa", "Theia", "Thule", "Titan", "Umbriel",
  "Vela", "Xanthe", "Zephyrus"
];

export const EMPIRES = [
  { name: "Aurora Combine", color: "#7cd9ff", accent: "#c4f4ff", temperament: 0.34 },
  { name: "Crimson Dominion", color: "#ff7f8a", accent: "#ffd3d9", temperament: 0.72 },
  { name: "Viridian League", color: "#8fe7aa", accent: "#dafbe2", temperament: 0.44 },
  { name: "Amber Syndicate", color: "#ffc878", accent: "#ffe6be", temperament: 0.58 }
];

export const RELATIONS = {
  war: { name: "War", color: "#ff7e7e" },
  neutral: { name: "Neutral", color: "#9cb6cf" },
  truce: { name: "Truce", color: "#ffcf8a" },
  alliance: { name: "Alliance", color: "#9ef7d3" }
};

export const WAYPOINT_ORDER_OPTIONS = [
  { value: "none", label: "Do nothing" },
  { value: "drop_all", label: "Drop all ships" },
  { value: "collect_all", label: "Collect all ships" },
  { value: "drop_amount", label: "Drop specific amount" },
  { value: "collect_amount", label: "Collect specific amount" },
  { value: "garrison", label: "Garrison planet" }
];
