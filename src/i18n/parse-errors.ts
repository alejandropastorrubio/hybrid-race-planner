// Which text the page shows for each reason a file cannot be read.
import type { ParseErrorCode } from "../types";
import type { MessageKey } from "./en";

export const PARSE_ERROR_TEXT: Record<ParseErrorCode, MessageKey> = {
  empty: "errorFileEmpty",
  "wrong-format": "errorFileFormat",
  damaged: "errorFileDamaged",
  incomplete: "errorFileIncomplete",
  "not-an-activity": "errorFileNotActivity",
  "no-samples": "errorFileNoSamples",
  "no-position": "errorFileNoPosition",
  "no-time": "errorFileNoTime",
  "bad-time": "errorFileBadTime",
};
