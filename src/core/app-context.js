export const app = {
  dom: {},
  ctx: null,
  state: null,
  net: {
    enabled: false,
    connected: false,
    roomId: null,
    token: null,
    playerName: null,
    host: false,
    playerCount: 0,
    starCount: 0,
    gameName: null,
    settings: null,
    stream: null,
    seq: 0
  },
  ui: {
    activeTab: "empire",
    overlayHelpOpen: false,
    overlayStatsOpen: false,
    overlayInfraOpen: false,
    startScreenOpen: false,
    routeModeCarrierId: null,
    toastTimer: 0,
    dirty: true,
    forceSelectionRender: false,
    routeOrderDrafts: {},
    empireBatchUpgradeBudget: "100",
    diplomacySubtab: "relations",
    intelSubtab: "ledger",
    intelFilters: {
      stars: {
        name: "",
        owner: "all",
        infraMin: "",
        resourcesMin: "",
        visibility: "all"
      },
      carriers: {
        name: "",
        owner: "all",
        status: "all",
        shipsMin: "",
        visibility: "all"
      }
    },
    diplomacySelectedThreadId: null,
    diplomacyGiftDrafts: {},
    diplomacyTechDrafts: {},
    diplomacyComposeParticipants: {},
    diplomacyComposeSubject: "",
    diplomacyComposeBody: "",
    diplomacyReplyDrafts: {},
    diplomacyBulletinDraft: "",
    layout: {
      leftCollapsed: false,
      rightCollapsed: false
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
