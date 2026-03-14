// Edit the JSON block below to customize bulletin and news copy.
// Keep it valid JSON so both the browser client and Python server can load it.
export const BULLETIN_TEXT_JSON = String.raw`{
  "initialBulletin": "Galactic bulletin channel is now live. Behave with only moderate drama.",
  "cycleLines": [
    "Cycle desk: analysts confirm that pointing at the starmap still counts as strategy.",
    "Market watch: warp gate contractors insist this cycle is absolutely normal.",
    "Public service update: admirals are reminded not to park carriers inside diplomatic incidents.",
    "Cycle gossip: several empires deny rumours that their science budget is just vibes.",
    "Dispatch: a neutral world has once again reported being strategically adjacent to everything.",
    "Comms satire hour: every empire claims to be winning the fog of war.",
    "Economic review: accountants celebrate another profitable day in orbital paperwork.",
    "Culture beat: citizens rate the current galactic tension as spicy but manageable."
  ],
  "templates": {
    "warDeclaredDelayed": "{firstPlayer} and {secondPlayer} declared war. Hostilities begin in {hours}h.",
    "warDeclaredImmediate": "{firstPlayer} and {secondPlayer} are now in war.",
    "playerDefeated": "{player} has been removed from the galactic board.",
    "winnerControlsReach": "{player} now controls Orion's Reach.",
    "allEmpiresFallen": "All empires have fallen."
  }
}`;

export const BULLETIN_TEXT = Object.freeze(JSON.parse(BULLETIN_TEXT_JSON));

export function formatBulletinTemplate(templateKey, values = {}) {
  const template = BULLETIN_TEXT.templates && BULLETIN_TEXT.templates[templateKey];
  if (!template) {
    return "";
  }
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match;
  });
}

export function getCycleBulletinLine(clockHours, productionCycleHours, seed = 0) {
  const lines = BULLETIN_TEXT.cycleLines || [];
  if (!lines.length) {
    return "";
  }
  const cycleIndex = Math.max(0, Math.floor(clockHours / productionCycleHours));
  const seedOffset = Math.abs(Math.floor(seed || 0));
  return lines[(cycleIndex + seedOffset) % lines.length];
}
