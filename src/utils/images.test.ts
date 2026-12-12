import { describe, expect, it } from "vitest";
import { findImages } from "./images";

// The start of a PNG: signature, then the IHDR chunk with the size
const png = (width: number, height: number) => {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return btoa(String.fromCharCode(...bytes));
};

describe("findImages", () => {
  it("reads the size and patch grid of an inline PNG", () => {
    const uri = `data:image/png;base64,${png(1400, 850)}`;
    const text = `<|message_user|><|content_image|>${uri}<|end_message|>`;
    const [image] = findImages(text);
    expect(image).toMatchObject({
      start: text.indexOf("data:"),
      end: text.indexOf("data:") + uri.length,
      format: "png",
      width: 1400,
      height: 850,
      columns: 35, // ceil(1400 / 40)
      rows: 22, // ceil(850 / 40)
    });
  });

  it("leaves text without readable images alone", () => {
    expect(findImages("no images here")).toEqual([]);
    expect(findImages("data:image/png;base64,AAAA")).toEqual([]);
  });
});
