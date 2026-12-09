import { describe, expect, it } from "vitest";
import { lossWeight, segmentRoles } from "./roles";

const segs = (...texts: string[]) =>
  texts.map((text, idx) => ({ text, tokens: [{ id: idx, idx }] }));

describe("segmentRoles", () => {
  it("reads Inkling roles from the start token, keeping end of sampling with the model", () => {
    const roles = segmentRoles(
      segs(
        "<|message_user|>",
        "<|content_text|>",
        "Hi",
        "<|end_message|>",
        "<|message_model|>",
        "<|content_text|>",
        "Hello",
        "<|end_message|>",
        "<|content_model_end_sampling|>",
        "<|message_tool|>",
        "ok",
        "<|end_message|>",
        "trailing"
      )
    );
    expect(roles).toEqual([
      "user",
      "user",
      "user",
      "user",
      "model",
      "model",
      "model",
      "model",
      "model",
      "tool",
      "tool",
      "tool",
      null,
    ]);
    expect(roles.map(lossWeight)).toEqual([
      0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0,
    ]);
  });

  it("reads ChatML and Llama 3 roles from the text after the start token", () => {
    expect(
      segmentRoles(
        segs("<|im_start|>", "assistant", "\nHi", "<|im_end|>", "\n")
      )
    ).toEqual(["model", "model", "model", "model", null]);
    expect(
      segmentRoles(
        segs(
          "<|start_header_id|>",
          "system",
          "<|end_header_id|>",
          "\n\nBe brief",
          "<|eot_id|>"
        )
      )
    ).toEqual(["system", "system", "system", "system", "system"]);
  });
});
