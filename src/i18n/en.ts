// English texts. This file defines the list of keys: every other language
// must have exactly the same keys and the same {placeholders}.
export const en = {
  appTitle: "Hybrid race planner",
  appTagline: "Plan and review a race of 8 km of running and 8 workout stations.",
  privacyNote: "Your file is read on this device and never uploaded.",
  language: "Language",
  loadFile: "Load a watch file (FIT, TCX or GPX)",
  errorUnknownFormat: "This file type is not supported. Use FIT, TCX or GPX.",
  errorReadFailed: "The file could not be read: {reason}",
  splitsTitle: "Splits",
  splitsUnsure: "These splits are a guess. Check them before you trust them.",
  editSplits: "Correct the splits",
  segmentRun: "Run {n}",
  segmentStation: "Station {n}",
  targetTime: "Target time",
  planTitle: "Pacing plan",
  assumptionRunShare: "Share of the time spent running",
  assumptionRunFade: "Slowdown from one run to the next",
  assumptionStationWeight: "Weight of station {n}",
  makeCard: "Make the card",
  saveCard: "Save the image",
  strongest: "Strongest segment",
  weakest: "Weakest segment",
  differenceFromPlan: "Difference from the plan",
  aheadOfPlan: "{time} ahead of the plan",
  behindPlan: "{time} behind the plan",
  finishTime: "Finish time",
  onPlan: "On plan",
} as const;

export type MessageKey = keyof typeof en;
