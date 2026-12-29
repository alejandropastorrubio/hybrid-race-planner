// Sharing the card through the phone's own share sheet. The page never sends
// the image: it hands the file to the browser, and the user picks the app.

/** The two calls of `navigator` that sharing needs. Many browsers have neither. */
export interface Sharer {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files: File[] }) => Promise<void>;
}

export type ShareResult = "shared" | "cancelled" | "failed";

export function cardFile(image: Blob, name: string): File {
  return new File([image], name, { type: image.type || "image/png" });
}

/** True when this browser can share this file. Some can share links but not files. */
export function canShareFile(sharer: Sharer, file: File): boolean {
  if (typeof sharer.share !== "function" || typeof sharer.canShare !== "function") return false;
  try {
    return sharer.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Opens the share sheet. Must run in the user's tap, with the image already
 * made: Safari refuses it after a wait. Only the file goes, because some apps
 * keep the text and drop the image when they get both.
 */
export async function shareFile(sharer: Sharer, file: File): Promise<ShareResult> {
  if (!canShareFile(sharer, file)) return "failed";
  try {
    await sharer.share!({ files: [file] });
    return "shared";
  } catch (error) {
    // Closing the sheet is a choice, not a failure. Nor is a second tap while the
    // sheet is open: the browser refuses that one and the first goes on.
    const name = error instanceof Error ? error.name : "";
    return name === "AbortError" || name === "InvalidStateError" ? "cancelled" : "failed";
  }
}
