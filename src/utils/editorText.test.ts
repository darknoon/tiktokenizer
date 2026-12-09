import { describe, it, expect } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import {
  deleteToken,
  docToText,
  fragmentLines,
  joinLines,
  lineStarts,
  messageRanges,
  offsetToPos,
  splitLines,
  textToDoc,
} from "./editorText";

const paragraphs = (text: string) => fragmentLines(textToDoc(text).content);

describe("text <-> doc", () => {
  it("round trips, including blank lines", () => {
    const fixtures = [
      "",
      "hello",
      "a\nb",
      "a\n\n\nb\n",
      "\n\n",
      "A<|im_end|>",
      "A<|im_end|>B",
      "A<|im_end|>\nB",
      "A<|im_end|>\n",
      "A<|im_end|>\n\nB",
      "<|im_end|><|im_end|>\n<|eot_id|>x",
      "<|im_start|>a<|im_sep|>b<|im_end|><|im_start|>c<|im_sep|>d<|im_end|>",
      "<|start_header_id|>user<|end_header_id|>\n\nhi<|eot_id|><|start_header_id|>",
      "<|message_user|><|content_text|>Hi<|end_message|><|message_model|><|content_text|>Yo<|end_message|><|content_model_end_sampling|>",
    ];
    for (const text of fixtures) {
      expect(docToText(textToDoc(text))).toEqual(text);
    }
  });

  it("makes one paragraph per line", () => {
    expect(paragraphs("a\n\nb")).toEqual(["a", "", "b"]);
    expect(paragraphs("a\r\nb")).toEqual(["a", "b"]);
  });

  it("breaks after an end token without adding a newline", () => {
    expect(paragraphs("A<|im_end|>B")).toEqual(["A<|im_end|>", "B"]);
    expect(paragraphs("A<|im_end|>\nB")).toEqual(["A<|im_end|>", "", "B"]);
    expect(paragraphs("A<|im_end|>")).toEqual(["A<|im_end|>"]);
    expect(paragraphs("A<|eot_id|>B<|eot_id|>")).toEqual([
      "A<|eot_id|>",
      "B<|eot_id|>",
    ]);

    expect(joinLines(["A<|im_end|>", "B"])).toEqual("A<|im_end|>B");
    expect(joinLines(["A<|im_end|>", "", "B"])).toEqual("A<|im_end|>\nB");
  });

  it("leaves text typed after an end token alone when reading", () => {
    expect(joinLines(["A<|im_end|>B", "C"])).toEqual("A<|im_end|>B\nC");
  });
});

describe("offsetToPos", () => {
  it("maps offsets across lines", () => {
    // <doc><p>ab</p><p></p><p>cd</p></doc>
    const starts = lineStarts(splitLines("ab\n\ncd"));
    expect(offsetToPos(starts, 0)).toBe(1);
    expect(offsetToPos(starts, 2)).toBe(3); // end of "ab"
    expect(offsetToPos(starts, 3)).toBe(5); // the empty line
    expect(offsetToPos(starts, 4)).toBe(7); // "c"
    expect(offsetToPos(starts, 6)).toBe(9); // end of "cd"
  });

  it("maps offsets after a virtual break", () => {
    const text = "A<|im_end|>BC";
    const doc = textToDoc(text);
    const starts = lineStarts(fragmentLines(doc.content));

    // "B" and "C" as tokens: text offsets 11..12 and 12..13
    const b = [offsetToPos(starts, 11), offsetToPos(starts, 12)] as const;
    const c = [offsetToPos(starts, 12), offsetToPos(starts, 13)] as const;
    expect(doc.textBetween(...b)).toEqual("B");
    expect(doc.textBetween(...c)).toEqual("C");

    // the end token itself: 1..11
    expect(
      doc.textBetween(offsetToPos(starts, 1), offsetToPos(starts, 11))
    ).toEqual("<|im_end|>");
  });

  it("agrees with the doc for every character", () => {
    const text = "a<|im_end|>\nb<|eot_id|>c\n\nd<|im_end|>";
    const doc = textToDoc(text);
    const starts = lineStarts(fragmentLines(doc.content));
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "\n") continue;
      const from = offsetToPos(starts, i);
      expect(doc.textBetween(from, from + 1)).toEqual(text[i]);
    }
  });
});

describe("messageRanges", () => {
  const ranges = (text: string) => messageRanges(splitLines(text));

  it("finds a single-line message", () => {
    expect(ranges("<|im_start|>user<|im_sep|>hi<|im_end|>")).toEqual([
      { first: 0, last: 0 },
    ]);
  });

  it("finds a multi-line message", () => {
    expect(
      ranges("<|start_header_id|>user<|end_header_id|>\n\nhi\nthere<|eot_id|>")
    ).toEqual([{ first: 0, last: 3 }]);
  });

  it("runs an unterminated message to the end", () => {
    expect(ranges("intro\n<|im_start|>assistant<|im_sep|>\nhello")).toEqual([
      { first: 1, last: 2 },
    ]);
  });

  it("finds two messages, also without a newline between them", () => {
    const a = "<|im_start|>a<|im_sep|>1\n2<|im_end|>";
    const b = "<|im_start|>b<|im_sep|>3<|im_end|>";
    const expected = [
      { first: 0, last: 1 },
      { first: 2, last: 2 },
    ];
    expect(ranges(a + b)).toEqual(expected);
    expect(messageRanges([...splitLines(a), ...splitLines(b)])).toEqual(
      expected
    );
  });

  it("closes an open message before the next start", () => {
    expect(ranges("<|im_start|>a\nb\n<|im_start|>c<|im_end|>")).toEqual([
      { first: 0, last: 1 },
      { first: 2, last: 2 },
    ]);
  });

  describe("role-token messages", () => {
    const user = "<|message_user|><|content_text|>Hello<|end_message|>";
    const model = "<|message_model|><|content_text|>Hi\nthere<|end_message|>";

    it("finds a single message", () => {
      expect(ranges(user)).toEqual([{ first: 0, last: 0 }]);
      expect(
        ranges("<|message_tool|><|content_text|>1<|end_message|>")
      ).toEqual([{ first: 0, last: 0 }]);
    });

    it("finds two adjacent messages, split by a virtual break", () => {
      expect(splitLines(user + model)).toEqual([user, ...model.split("\n")]);
      expect(joinLines(splitLines(user + model))).toEqual(user + model);
      expect(ranges(user + model)).toEqual([
        { first: 0, last: 0 },
        { first: 1, last: 2 },
      ]);
    });

    it("keeps the end-of-sampling token with the assistant message", () => {
      const end = "<|content_model_end_sampling|>";
      const text = user + model + end;
      expect(splitLines(text).at(-1)).toEqual(model.split("\n").at(-1) + end);
      expect(joinLines(splitLines(text + user))).toEqual(text + user);
      expect(ranges(text)).toEqual([
        { first: 0, last: 0 },
        { first: 1, last: 2 },
      ]);
      // ...and the next message starts on its own line
      expect(splitLines(text + user).at(-1)).toEqual(user);
      expect(ranges(text + user)).toEqual([
        { first: 0, last: 0 },
        { first: 1, last: 2 },
        { first: 3, last: 3 },
      ]);
    });
  });

  it("ignores text outside messages", () => {
    expect(ranges("before\n<|im_start|>a<|im_end|>\nafter")).toEqual([
      { first: 1, last: 1 },
    ]);
    expect(ranges("no messages\nhere")).toEqual([]);
  });
});

describe("deleteToken", () => {
  const tokens = { current: ["<|im_start|>", "<|im_end|>"] };
  // Runs the command with the cursor at `offset` in a one-line document
  const run = (text: string, offset: number, direction: -1 | 1) => {
    const doc = textToDoc(text);
    let state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, offset + 1),
    });
    const handled = deleteToken(tokens, direction)(
      state,
      (tr) => (state = state.apply(tr))
    );
    return { handled, text: docToText(state.doc) };
  };

  it("removes a whole token with Backspace right after it", () => {
    expect(run("a<|im_start|>b", 13, -1)).toEqual({
      handled: true,
      text: "ab",
    });
  });

  it("removes a whole token with Delete right before it", () => {
    expect(run("a<|im_start|>b", 1, 1)).toEqual({ handled: true, text: "ab" });
  });

  it("leaves the keys alone inside a token or after plain text", () => {
    expect(run("a<|im_start|>b", 6, -1).handled).toBe(false);
    expect(run("a<|im_start|>b", 6, 1).handled).toBe(false);
    expect(run("a<|im_start|>b", 14, -1).handled).toBe(false);
  });
});
