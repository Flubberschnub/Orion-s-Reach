export const app = {
  dom: {},
  ctx: null,
  state: null,
  ui: {
    activeTab: "overview",
    overlayHelpOpen: false,
    overlayStatsOpen: false,
    routeModeCarrierId: null,
    toastTimer: 0,
    dirty: true,
    forceSelectionRender: false,
    routeOrderDrafts: {},
    batchUpgradeBudgets: {},
    layout: {
      leftCollapsed: false,
      rightCollapsed: false,
      bottomCollapsed: false,
      bottomExpanded: false
    },
    camera: {
      distance: 980,
      yaw: -0.75,
      pitch: 0.58,
      target: { x: 0, y: 0, z: 0 }
    },
    backgroundStars: [],
    hitTargets: [],
    pointers: {},
    pendingTap: null,
    gesture: null,
    frameLast: 0,
    accumulator: 0
  }
};