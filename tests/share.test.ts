import { describe, expect, it, vi } from "vitest";
import { canShareFile, cardFile, shareFile, type Sharer } from "../src/share";

const file = cardFile(new Blob(["png"], { type: "image/png" }), "race-card.png");
const named = (name: string) => Object.assign(new Error(name), { name });

describe("sharing the card", () => {
  it("makes a PNG file with the name", () => {
    expect(file).toMatchObject({ name: "race-card.png", type: "image/png", size: 3 });
    expect(cardFile(new Blob(["x"]), "a.png").type).toBe("image/png");
  });

  it.each<[string, Sharer, boolean]>([
    ["has no sharing", {}, false],
    ["shares links only, from before files could be shared", { share: async () => {} }, false],
    ["refuses files", { share: async () => {}, canShare: () => false }, false],
    [
      "throws when asked",
      {
        share: async () => {},
        canShare: () => {
          throw new TypeError("no");
        },
      },
      false,
    ],
    ["shares PNG files", { share: async () => {}, canShare: ({ files }) => files[0]?.type === "image/png" }, true],
  ])("knows when a browser %s", (_, sharer, expected) => {
    expect(canShareFile(sharer, file)).toBe(expected);
  });

  it("gives the sheet the file and nothing else", async () => {
    const share = vi.fn(async () => {});
    expect(await shareFile({ share, canShare: () => true }, file)).toBe("shared");
    expect(share).toHaveBeenCalledExactlyOnceWith({ files: [file] });
  });

  it("tells a closed sheet from a failure", async () => {
    const failing = (name: string): Sharer => ({ canShare: () => true, share: () => Promise.reject(named(name)) });
    expect(await shareFile(failing("AbortError"), file)).toBe("cancelled");
    // A second tap while the sheet is still open.
    expect(await shareFile(failing("InvalidStateError"), file)).toBe("cancelled");
    expect(await shareFile(failing("NotAllowedError"), file)).toBe("failed");
    expect(await shareFile({}, file)).toBe("failed");
  });

  it("calls the browser as its own method, which navigator needs", async () => {
    const sharer = {
      calls: 0,
      canShare() {
        return this === sharer;
      },
      async share() {
        if (this !== sharer) throw new TypeError("Illegal invocation");
        this.calls++;
      },
    };
    expect(await shareFile(sharer, file)).toBe("shared");
    expect(sharer.calls).toBe(1);
  });
});
