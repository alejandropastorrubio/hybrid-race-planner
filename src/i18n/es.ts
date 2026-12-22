import type { MessageKey } from "./en";

// Spanish texts.
export const es: Record<MessageKey, string> = {
  appTitle: "Planificador de carreras híbridas",
  appTagline: "Planifica y analiza una carrera de 8 km corriendo y 8 estaciones de ejercicio.",
  privacyNote: "Tu archivo se lee en este dispositivo y nunca se sube.",
  language: "Idioma",
  loadFile: "Carga un archivo del reloj (FIT, TCX o GPX)",
  errorUnknownFormat: "Este tipo de archivo no es compatible. Usa FIT, TCX o GPX.",
  errorReadFailed: "No se ha podido leer el archivo: {reason}",
  splitsTitle: "Parciales",
  splitsUnsure: "Estos parciales son una estimación. Revísalos antes de fiarte de ellos.",
  editSplits: "Corrige los parciales",
  segmentRun: "Carrera {n}",
  segmentStation: "Estación {n}",
  targetTime: "Tiempo objetivo",
  planTitle: "Plan de ritmo",
  assumptionRunShare: "Parte del tiempo corriendo",
  assumptionRunFade: "Pérdida de ritmo de una carrera a la siguiente",
  assumptionStationWeight: "Peso de la estación {n}",
  makeCard: "Crea la tarjeta",
  saveCard: "Guarda la imagen",
  strongest: "Mejor segmento",
  weakest: "Peor segmento",
  differenceFromPlan: "Diferencia con el plan",
  aheadOfPlan: "{time} por delante del plan",
  behindPlan: "{time} por detrás del plan",
};
