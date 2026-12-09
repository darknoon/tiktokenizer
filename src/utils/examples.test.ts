import { describe, expect, it } from "vitest";
import { docToText, textToDoc } from "./editorText";
import { EXAMPLES, examplesFor, exampleText } from "./examples";

describe("examples", () => {
  it("survive a round trip through the editor document", () => {
    for (const { text } of EXAMPLES) {
      for (const t of typeof text === "string" ? [text] : Object.values(text)) {
        expect(docToText(textToDoc(t))).toBe(t);
      }
    }
  });

  it("offers every format a chat example and the plain ones", () => {
    for (const format of ["chatml", "llama3", "inkling"] as const) {
      const names = examplesFor(format).map((e) => e.name);
      expect(names).toContain("Chat");
      expect(names).toContain("Plain text");
      expect(exampleText("Chat", format)).toBeTruthy();
    }
    expect(examplesFor("chatml").map((e) => e.name)).not.toContain("Thinking");
    expect(examplesFor("inkling").map((e) => e.name)).toContain("Agent trace");
  });
});
