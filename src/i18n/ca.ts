import type { MessageKey } from "./en";

// Catalan texts.
export const ca: Record<MessageKey, string> = {
  appTitle: "Planificador de curses híbrides",
  appTagline: "Planifica i analitza una cursa de 8 km corrent i 8 estacions d'exercici.",
  privacyNote: "El teu fitxer es llegeix en aquest dispositiu i no es puja mai.",
  language: "Idioma",
  loadFile: "Carrega un fitxer del rellotge (FIT, TCX o GPX)",
  errorUnknownFormat: "Aquest tipus de fitxer no és compatible. Fes servir FIT, TCX o GPX.",
  errorReadFailed: "No s'ha pogut llegir el fitxer: {reason}",
  splitsTitle: "Parcials",
  splitsUnsure: "Aquests parcials són una estimació. Revisa'ls abans de fiar-te'n.",
  editSplits: "Corregeix els parcials",
  segmentRun: "Carrera {n}",
  segmentStation: "Estació {n}",
  targetTime: "Temps objectiu",
  planTitle: "Pla de ritme",
  assumptionRunShare: "Part del temps corrent",
  assumptionRunFade: "Pèrdua de ritme d'una carrera a la següent",
  assumptionStationWeight: "Pes de l'estació {n}",
  makeCard: "Crea la targeta",
  saveCard: "Desa la imatge",
  strongest: "Millor segment",
  weakest: "Pitjor segment",
  differenceFromPlan: "Diferència amb el pla",
  aheadOfPlan: "{time} per davant del pla",
  behindPlan: "{time} per darrere del pla",
};
