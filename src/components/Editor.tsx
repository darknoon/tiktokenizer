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
import type { Segment } from "~/utils/segments";

export { docToText, textToDoc, textToFragment };

type TokenMeta = { segments: Segment[] | undefined };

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

/** Colour each token. Skipped when the segments are for a different text. */
function tokenDecorations(
  doc: Node,
  segments: Segment[],
  specialTokens: string[]
): Decoration[] {
  const length = segments.reduce((sum, s) => sum + s.text.length, 0);
  if (length !== docToText(doc).length) return [];

  const starts = lineStarts(fragmentLines(doc.content));
  const decorations: Decoration[] = [];
  let offset = 0;

  segments.forEach((segment, i) => {
    const end = offset + segment.text.length;
    if (end > offset) {
      const color = COLORS[i % COLORS.length]!;
      decorations.push(
        Decoration.inline(
          offsetToPos(starts, offset),
          offsetToPos(starts, end),
          {
            class: specialTokens.includes(segment.text)
              ? `${color} special-token`
              : color,
            "data-token": String(i),
            "data-ids": segment.tokens.map((t) => t.id).join(", "),
          }
        )
      );
    }
    offset = end;
  });
  return decorations;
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
              specialTokens.current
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
  specialTokens: string[];
}) {
  const mount = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>();
  const onChange = useRef(props.onChange);
  const specialTokens = useRef(props.specialTokens);
  const defaultValue = useRef(props.defaultValue);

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
        ],
      }),
      attributes: {
        class:
          "min-h-[256px] whitespace-pre-wrap break-words p-2 font-mono text-sm leading-6 outline-none",
      },
      // The default parser collapses blank lines
      clipboardTextParser: (text) => new Slice(textToFragment(text), 1, 1),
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
    const meta: TokenMeta = { segments: props.segments };
    view.dispatch(view.state.tr.setMeta(tokenKey, meta));
  }, [props.segments]);

  return (
    <div
      ref={mount}
      className="relative rounded-md border shadow-sm focus-within:ring-2 focus-within:ring-slate-300"
    />
  );
}
