import { Fragment, Schema, type Node } from "prosemirror-model";
import type { Command } from "prosemirror-state";

// The editor is plain text: one paragraph per line, and the text of the
// document is exactly the string that gets tokenized.
//
// One twist: the paragraph break after a block's END token is virtual. It is
// a break in the editor (so each message is its own card) but contributes no
// "\n" to the text. `separatorAfter` is the single place that rule lives.

export const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: {
      content: "text*",
      toDOM: () => ["p", 0],
      parseDOM: [{ tag: "p" }],
    },
    text: {},
  },
});

/**
 * Special tokens that open and close a message block. A `suffix` token right
 * after the end token stays with that message: Inkling closes the assistant's
 * turn with one after its last part.
 */
export const BLOCKS: { starts: string[]; end: string; suffix?: string }[] = [
  { starts: ["<|im_start|>"], end: "<|im_end|>" },
  { starts: ["<|start_header_id|>"], end: "<|eot_id|>" },
  {
    starts: [
      "<|message_user|>",
      "<|message_model|>",
      "<|message_system|>",
      "<|message_tool|>",
    ],
    end: "<|end_message|>",
    suffix: "<|content_model_end_sampling|>",
  },
];

const endsBlock = (line: string) =>
  BLOCKS.some(
    (b) =>
      line.endsWith(b.end) ||
      (b.suffix != null && line.endsWith(b.end + b.suffix))
  );

/** What a paragraph break after `line` contributes to the text. */
const separatorAfter = (line: string) => (endsBlock(line) ? "" : "\n");

export function joinLines(lines: string[]): string {
  return lines
    .map((line, i) =>
      i < lines.length - 1 ? line + separatorAfter(line) : line
    )
    .join("");
}

/** Inverse of joinLines: joinLines(splitLines(text)) === text. */
export function splitLines(text: string): string[] {
  const lines: string[] = [];
  let prev: string | undefined;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    // A real "\n" right after an END token shows up as a blank line, since the
    // break after the END token itself is virtual.
    if (prev !== undefined && endsBlock(prev)) lines.push("");

    // Break after every END token (and its suffix) that is followed by more
    // text.
    let rest = raw;
    for (;;) {
      const cut = BLOCKS.map((b) => ({ at: rest.indexOf(b.end), b }))
        .filter(({ at }) => at >= 0)
        .map(({ at, b }) => {
          const cut = at + b.end.length;
          return b.suffix != null && rest.startsWith(b.suffix, cut)
            ? cut + b.suffix.length
            : cut;
        })
        .sort((a, b) => a - b)[0];
      if (cut === undefined || cut === rest.length) break;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    lines.push(rest);
    prev = raw;
  }
  return lines;
}

export type LineStart = {
  /** Offset of the line's first character in the text. */
  offset: number;
  /** Document position of the start of the line's paragraph content. */
  pos: number;
};

export function lineStarts(lines: string[]): LineStart[] {
  const starts: LineStart[] = [];
  let offset = 0;
  let pos = 1;
  for (const line of lines) {
    starts.push({ offset, pos });
    offset += line.length + separatorAfter(line).length;
    pos += line.length + 2; // close this paragraph, open the next
  }
  return starts;
}

/** Map an offset in the text to a document position. */
export function offsetToPos(starts: LineStart[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]!.offset <= offset) lo = mid;
    else hi = mid - 1;
  }
  const start = starts[lo]!;
  return start.pos + offset - start.offset;
}

/**
 * Lines (0-based, inclusive) covered by each message block. A line with a
 * start token opens a message; it runs to the line with the matching end
 * token, the line before the next start token, or the end of the text.
 */
export function messageRanges(lines: string[]) {
  const ranges: { first: number; last: number }[] = [];
  let open: { first: number; end: string } | undefined;

  lines.forEach((line, i) => {
    let searchFrom = 0;
    const start = BLOCKS.flatMap((b) =>
      b.starts.map((token) => ({ at: line.indexOf(token), token, end: b.end }))
    )
      .filter(({ at }) => at >= 0)
      .sort((a, b) => a.at - b.at)[0];

    if (start) {
      if (open) ranges.push({ first: open.first, last: i - 1 });
      open = { first: i, end: start.end };
      searchFrom = start.at + start.token.length;
    }
    if (open && line.indexOf(open.end, searchFrom) >= 0) {
      ranges.push({ first: open.first, last: i });
      open = undefined;
    }
  });

  if (open) ranges.push({ first: open.first, last: lines.length - 1 });
  return ranges;
}

export function fragmentLines(fragment: Fragment): string[] {
  const lines: string[] = [];
  fragment.forEach((node) => lines.push(node.textContent));
  return lines;
}

export const fragmentToText = (fragment: Fragment) =>
  joinLines(fragmentLines(fragment));

export const docToText = (doc: Node) => fragmentToText(doc.content);

export function textToFragment(text: string): Fragment {
  return Fragment.from(
    splitLines(text).map((line) =>
      schema.node("paragraph", null, line ? schema.text(line) : undefined)
    )
  );
}

export const textToDoc = (text: string) =>
  schema.node("doc", null, textToFragment(text));

/**
 * Backspace right after a special token (or Delete right before one) removes
 * the whole token. With the cursor inside a token, keys edit it as plain text.
 */
export function deleteToken(
  specialTokens: { current: string[] },
  direction: -1 | 1
): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty) return false;

    const text = $from.parent.textContent;
    const at = $from.parentOffset;
    const token = specialTokens.current
      .filter((t) =>
        direction < 0 ? text.endsWith(t, at) : text.startsWith(t, at)
      )
      .sort((a, b) => b.length - a.length)[0];
    if (!token) return false;

    const from = direction < 0 ? $from.pos - token.length : $from.pos;
    dispatch?.(state.tr.delete(from, from + token.length).scrollIntoView());
    return true;
  };
}
