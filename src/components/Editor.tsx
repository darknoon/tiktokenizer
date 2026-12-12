import { useEffect, useRef } from "react";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { Slice, type Node } from "prosemirror-model";
import { EditorState, Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";

import { autocomplete } from "~/components/autocomplete";
import { COLORS } from "~/utils/colors";
import {
  deleteToken,
  docToText,
  fragmentLines,
  fragmentToText,
  lineStarts,
  messageRanges,
  offsetToPos,
  textToDoc,
  textToFragment,
} from "~/utils/editorText";
import { surprisalColor } from "~/utils/perplexity";
import { PATCH, type InlineImage } from "~/utils/images";
import type { Segment } from "~/utils/segments";

export { docToText, textToDoc, textToFragment };

type TokenMeta = {
  segments: Segment[] | undefined;
  values: (number | null)[] | undefined;
  colors: Colors;
};

/** Cycle a colour per token, plain text, or a class per segment */
type Colors = boolean | (string | null)[];

const tokenKey = new PluginKey<DecorationSet>("tokens");

/** Outline each message block as one card, by decorating its paragraphs. */
function messageDecorations(doc: Node): Decoration[] {
  const lines = fragmentLines(doc.content);
  const starts = lineStarts(lines);
  const decorations: Decoration[] = [];

  for (const { first, last } of messageRanges(lines)) {
    for (let line = first; line <= last; line++) {
      const from = starts[line]!.pos - 1;
      const classes = ["msg"];
      if (line === first) classes.push("msg-first");
      if (line === last) classes.push("msg-last");
      decorations.push(
        Decoration.node(
          from,
          from + lines[line]!.length + 2,
          { class: classes.join(" ") },
          { message: true }
        )
      );
    }
  }
  return decorations;
}

/**
 * Colour each token: cycling colours, a class per segment, or shaded by
 * `values` (surprisal in bits, one per segment). Skipped when the segments are for a different text.
 */
function tokenDecorations(
  doc: Node,
  segments: Segment[],
  specialTokens: string[],
  values?: (number | null)[],
  colors: Colors = true
): Decoration[] {
  const length = segments.reduce((sum, s) => sum + s.text.length, 0);
  if (length !== docToText(doc).length) return [];

  const scored = values?.length === segments.length ? values : undefined;
  const starts = lineStarts(fragmentLines(doc.content));
  const decorations: Decoration[] = [];
  let offset = 0;

  segments.forEach((segment, i) => {
    const end = offset + segment.text.length;
    if (segment.image) {
      // The data URI stays in the text but is hidden behind its patch grid
      const from = offsetToPos(starts, offset);
      decorations.push(
        Decoration.inline(from, offsetToPos(starts, end), {
          class: "image-source",
          "data-token": String(i),
        }),
        Decoration.widget(from, () => imageGrid(segment.image!, i), {
          side: -1,
          key: `image-${i}-${segment.image.start}-${segment.text.length}`,
          ignoreSelection: true,
        })
      );
    } else if (end > offset) {
      const fill = Array.isArray(colors)
        ? colors[i]
        : colors && !scored
        ? COLORS[i % COLORS.length]
        : null;
      const classes = fill ? [fill] : [];
      if (specialTokens.includes(segment.text)) classes.push("special-token");
      const attrs: Record<string, string> = {
        "data-token": String(i),
        "data-ids": segment.tokens.map((t) => t.id).join(", "),
      };
      if (classes.length > 0) attrs.class = classes.join(" ");
      const bits = scored?.[i];
      if (bits != null) {
        attrs.style = `background-color: ${surprisalColor(bits)}`;
        attrs["data-bits"] = bits.toFixed(2);
      }
      decorations.push(
        Decoration.inline(
          offsetToPos(starts, offset),
          offsetToPos(starts, end),
          attrs
        )
      );
    }
    offset = end;
  });
  return decorations;
}

/** Largest width an image is drawn at, in CSS pixels */
const IMAGE_MAX_WIDTH = 480;

/**
 * An inline image with its patch grid over it: one cell per position the
 * model sees. The grid can run past the image's edge, since partial patches
 * at the right and bottom still take a whole position.
 */
function imageGrid(image: InlineImage, token: number): HTMLElement {
  const scale = Math.min(1, IMAGE_MAX_WIDTH / (image.columns * PATCH));
  const cell = PATCH * scale;
  const box = document.createElement("span");
  box.className = "image-grid";
  box.contentEditable = "false";
  box.dataset.token = String(token);
  box.dataset.columns = String(image.columns);
  box.dataset.rows = String(image.rows);
  box.style.width = `${image.columns * cell}px`;
  box.style.height = `${image.rows * cell}px`;
  box.style.backgroundSize = `${cell}px ${cell}px`;

  const img = document.createElement("img");
  img.src = `data:image/${image.format};base64,${image.data}`;
  img.alt = `${image.width}×${image.height} image`;
  img.draggable = false;
  img.style.width = `${image.width * scale}px`;
  img.style.height = `${image.height * scale}px`;
  box.append(img);
  return box;
}

/**
 * Mark spaces, tabs and real newlines. A paragraph break after a block's end
 * token is virtual (no "\n" in the text), so it gets no newline mark.
 */
function whitespaceDecorations(doc: Node): Decoration[] {
  const lines = fragmentLines(doc.content);
  const starts = lineStarts(lines);
  const decorations: Decoration[] = [];

  lines.forEach((line, i) => {
    const { pos, offset } = starts[i]!;
    for (let column = 0; column < line.length; column++) {
      const char = line[column];
      if (char !== " " && char !== "\t") continue;
      decorations.push(
        Decoration.inline(pos + column, pos + column + 1, {
          class: char === " " ? "ws-space" : "ws-tab",
        })
      );
    }
    const next = starts[i + 1];
    if (next && next.offset > offset + line.length) {
      // An element of its own, so the page can tell when it is hovered and
      // outline it: `data-newline` is the offset of the "\n" in the text
      const at = offset + line.length;
      decorations.push(
        Decoration.widget(
          pos + line.length,
          () => {
            const mark = document.createElement("span");
            mark.className = "ws-newline";
            mark.textContent = "↵";
            mark.contentEditable = "false";
            mark.dataset.newline = String(at);
            return mark;
          },
          { side: 1, key: `newline-${at}`, ignoreSelection: true }
        )
      );
    }
  });
  return decorations;
}

/** Whitespace marks, while `enabled.current` is on. */
function whitespace(enabled: { current: boolean }) {
  let cache: { doc: Node; set: DecorationSet } | undefined;
  return new Plugin({
    props: {
      decorations({ doc }) {
        if (!enabled.current) return null;
        if (cache?.doc !== doc) {
          cache = {
            doc,
            set: DecorationSet.create(doc, whitespaceDecorations(doc)),
          };
        }
        return cache.set;
      },
    },
  });
}

function highlight(specialTokens: { current: string[] }) {
  return new Plugin<DecorationSet>({
    key: tokenKey,
    state: {
      init: (_, { doc }) => DecorationSet.create(doc, messageDecorations(doc)),
      apply(tr, set) {
        const meta = tr.getMeta(tokenKey) as TokenMeta | undefined;
        if (meta) {
          return DecorationSet.create(tr.doc, [
            ...messageDecorations(tr.doc),
            ...tokenDecorations(
              tr.doc,
              meta.segments ?? [],
              specialTokens.current,
              meta.values,
              meta.colors
            ),
          ]);
        }
        if (!tr.docChanged) return set;

        // Tokens arrive a render later, so just move the old ones along.
        // Message outlines are cheap: rebuild them right away.
        const mapped = set.map(tr.mapping, tr.doc);
        return mapped
          .remove(mapped.find(undefined, undefined, (spec) => spec.message))
          .add(tr.doc, messageDecorations(tr.doc));
      },
    },
    props: {
      decorations: (state) => tokenKey.getState(state),
    },
  });
}

/**
 * Plain-text editor: its text is exactly the string that gets tokenized.
 * Uncontrolled; `defaultValue` only seeds it.
 */
export function Editor(props: {
  defaultValue: string;
  onChange: (text: string) => void;
  segments: Segment[] | undefined;
  /** Surprisal in bits per segment; shades the tokens instead of colouring */
  values?: (number | null)[];
  /** Cycle a background colour per token (default), plain text when off, or
   * a background class per segment */
  colors?: Colors;
  /** Mark spaces, tabs and newlines */
  whitespace?: boolean;
  specialTokens: string[];
}) {
  const mount = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>();
  const onChange = useRef(props.onChange);
  const specialTokens = useRef(props.specialTokens);
  const defaultValue = useRef(props.defaultValue);
  // Read while rendering decorations; the dispatch below redraws on a change
  const showWhitespace = useRef(props.whitespace ?? false);
  showWhitespace.current = props.whitespace ?? false;

  useEffect(() => {
    onChange.current = props.onChange;
    specialTokens.current = props.specialTokens;
  });

  useEffect(() => {
    const view = new EditorView(mount.current, {
      state: EditorState.create({
        doc: textToDoc(defaultValue.current),
        plugins: [
          history(),
          keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
          autocomplete(specialTokens), // before baseKeymap, to claim Enter
          keymap({
            Backspace: deleteToken(specialTokens, -1),
            Delete: deleteToken(specialTokens, 1),
          }),
          keymap(baseKeymap),
          highlight(specialTokens),
          whitespace(showWhitespace),
        ],
      }),
      attributes: {
        // Wrapping comes from prosemirror.css: `white-space: break-spaces`, so
        // a long run of spaces wraps instead of hanging past the edge.
        // `overflow-wrap: anywhere` also breaks long strings with no spaces
        // (escaped JSON, base64), which would otherwise widen the whole page
        class:
          "flex-1 py-2 font-mono text-sm leading-6 outline-none [overflow-wrap:anywhere]",
      },
      // The default parser collapses blank lines
      // Full-page editor: the page scrolls, and the caret keeps clear of the edges
      scrollThreshold: 48,
      scrollMargin: 48,
      clipboardTextParser: (text) => new Slice(textToFragment(text), 1, 1),
      // Always paste the plain text. The HTML that editors and browsers put
      // on the clipboard loses newlines and skips the message splitting
      // Dropping a text file replaces the whole text with the file's
      handleDrop(view, event) {
        const file = event.dataTransfer?.files[0];
        if (!file) return false;
        event.preventDefault();
        void file.text().then((text) => {
          const { doc, tr } = view.state;
          view.dispatch(
            tr.replaceWith(0, doc.content.size, textToFragment(text))
          );
        });
        return true;
      },
      handlePaste(view, event) {
        const text = event.clipboardData?.getData("text/plain");
        if (!text) return false;
        const slice = new Slice(textToFragment(text), 1, 1);
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
        return true;
      },
      clipboardTextSerializer: (slice) => fragmentToText(slice.content),
      dispatchTransaction(tr) {
        const state = view.state.apply(tr);
        view.updateState(state);
        if (tr.docChanged) onChange.current(docToText(state.doc));
      },
    });
    viewRef.current = view;
    return () => view.destroy();
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const meta: TokenMeta = {
      segments: props.segments,
      values: props.values,
      colors: props.colors ?? true,
    };
    view.dispatch(view.state.tr.setMeta(tokenKey, meta));
  }, [props.segments, props.values, props.colors, props.whitespace]);

  return (
    <div
      ref={mount}
      // The editable element itself fills the box, so a click anywhere lands in it
      className="relative flex min-h-[256px] flex-col"
    />
  );
}
