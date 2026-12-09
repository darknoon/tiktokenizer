import { Slice } from "prosemirror-model";
import { Mapping } from "prosemirror-transform";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import {
  lineStarts,
  offsetToPos,
  splitLines,
  textToFragment,
} from "~/utils/editorText";

// Accepting one of these tokens inserts the whole message; `{name}` parts are
// placeholders that Tab steps through.
const TEMPLATES: Record<string, string> = {
  "<|im_start|>": "<|im_start|>{role}<|im_sep|>{content}<|im_end|>",
  "<|start_header_id|>":
    "<|start_header_id|>{role}<|end_header_id|>\n\n{content}<|eot_id|>",
  ...Object.fromEntries(
    ["user", "model", "system", "tool"].map((role) => [
      `<|message_${role}|>`,
      `<|message_${role}|><|content_text|>{content}<|end_message|>`,
    ])
  ),
};

const MAX_ITEMS = 8;

type State = {
  active: boolean;
  /** Start of the text being completed (the "<") */
  from: number;
  query: string;
  items: string[];
  index: number;
  /** Escape or a cursor move; stay hidden until the next doc change */
  dismissed: boolean;
  placeholders: DecorationSet;
};

type Meta = { dismiss?: boolean; index?: number; placeholders?: Decoration[] };

const key = new PluginKey<State>("autocomplete");

function findItems(query: string, tokens: string[]) {
  const q = query.toLowerCase();
  const prefixed = tokens.filter((t) => t.toLowerCase().startsWith(q));
  const items =
    prefixed.length > 0
      ? prefixed
      : tokens.filter((t) => t.toLowerCase().includes(q.slice(1)));
  return items.slice(0, MAX_ITEMS);
}

/** Template (or bare token) → text to insert and the placeholder ranges in it */
function expand(token: string, tokens: string[]) {
  const template = TEMPLATES[token];
  const usable =
    template != null &&
    (template.match(/<\|.*?\|>/g) ?? []).every((t) => tokens.includes(t));

  let text = "";
  const placeholders: [number, number][] = [];
  (usable ? template : token).split(/\{(\w+)\}/).forEach((part, i) => {
    if (i % 2 === 1) placeholders.push([text.length, text.length + part.length]);
    text += part;
  });
  return { text, placeholders };
}

function accept(view: EditorView, token: string, tokens: string[]) {
  const state = key.getState(view.state);
  if (!state) return;

  const { text, placeholders } = expand(token, tokens);
  const from = state.from;
  const tr = view.state.tr.replace(
    from,
    view.state.selection.from,
    new Slice(textToFragment(text), 1, 1)
  );

  // Positions in the inserted text, as if it were a document of its own
  const starts = lineStarts(splitLines(text));
  const ranges = placeholders.map(([a, b]) => ({
    from: from + offsetToPos(starts, a) - 1,
    to: from + offsetToPos(starts, b) - 1,
  }));

  const first = ranges[0];
  if (first) {
    tr.setSelection(TextSelection.create(tr.doc, first.from, first.to));
    const meta: Meta = {
      placeholders: ranges.map((r) =>
        Decoration.inline(r.from, r.to, { class: "placeholder" })
      ),
    };
    tr.setMeta(key, meta);
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

/** Select the next placeholder after the selection, if there is one. */
function selectNextPlaceholder(view: EditorView, placeholders: DecorationSet) {
  const { to } = view.state.selection;
  const next = placeholders
    .find(to)
    .filter((d) => d.from >= to)
    .sort((a, b) => a.from - b.from)[0];
  if (!next) return false;
  view.dispatch(
    view.state.tr
      .setSelection(TextSelection.create(view.state.doc, next.from, next.to))
      .scrollIntoView()
  );
  return true;
}

function createPopup(view: EditorView, tokens: { current: string[] }) {
  const el = document.createElement("div");
  el.className =
    "absolute z-10 hidden overflow-hidden rounded-md border bg-white py-1 font-mono text-xs shadow-md";
  const wrapper = view.dom.parentNode as HTMLElement | null;
  wrapper?.appendChild(el);

  const render = () => {
    const state = key.getState(view.state);
    if (!wrapper || !state?.active || !view.hasFocus()) {
      el.style.display = "none";
      return;
    }

    el.replaceChildren(
      ...state.items.map((item, i) => {
        const row = document.createElement("div");
        row.className =
          "cursor-pointer whitespace-nowrap px-2 py-1" +
          (i === state.index ? " bg-slate-100" : "");
        row.textContent = item;
        row.addEventListener("mousedown", (event) => {
          event.preventDefault(); // keep focus in the editor
          accept(view, item, tokens.current);
        });
        return row;
      })
    );

    const cursor = view.coordsAtPos(state.from);
    const box = wrapper.getBoundingClientRect();
    el.style.display = "block";
    el.style.left = `${cursor.left - box.left - wrapper.clientLeft}px`;
    el.style.top = `${cursor.bottom - box.top - wrapper.clientTop + 4}px`;
  };

  view.dom.addEventListener("focus", render);
  view.dom.addEventListener("blur", render);

  return {
    update: render,
    destroy() {
      view.dom.removeEventListener("focus", render);
      view.dom.removeEventListener("blur", render);
      el.remove();
    },
  };
}

/**
 * Suggests special tokens while typing `<...`, and tracks the placeholders of
 * inserted templates. `tokens` is read on every use, so it can change freely.
 */
export function autocomplete(tokens: { current: string[] }) {
  return new Plugin<State>({
    key,
    state: {
      init: () => ({
        active: false,
        from: 0,
        query: "",
        items: [],
        index: 0,
        dismissed: false,
        placeholders: DecorationSet.empty,
      }),
      apply(tr, prev, _oldState, state) {
        const meta = tr.getMeta(key) as Meta | undefined;

        // A placeholder is used up as soon as an edit touches it
        let placeholders = prev.placeholders;
        tr.steps.forEach((step, i) => {
          const map = step.getMap();
          map.forEach((from, to) => {
            placeholders = placeholders.remove(placeholders.find(from, to));
          });
          placeholders = placeholders.map(
            new Mapping([map]),
            tr.docs[i + 1] ?? tr.doc
          );
        });
        if (meta?.placeholders) {
          placeholders = placeholders.add(tr.doc, meta.placeholders);
        }

        // Only typing opens the popup; moving the cursor (a click, arrow keys)
        // closes it, as does Escape.
        const dismissed =
          meta?.dismiss ??
          (tr.docChanged ? false : tr.selectionSet || prev.dismissed);

        const { $from, empty } = state.selection;
        const before = $from.parent.textBetween(0, $from.parentOffset);
        const query = (empty && /<[^<>\s]*$/.exec(before)?.[0]) || "";
        const items = query ? findItems(query, tokens.current) : [];
        const index = query === prev.query ? meta?.index ?? prev.index : 0;

        return {
          active: !dismissed && items.length > 0,
          from: $from.pos - query.length,
          query,
          items,
          index: Math.max(0, Math.min(index, items.length - 1)),
          dismissed,
          placeholders,
        };
      },
    },
    view: (view) => createPopup(view, tokens),
    props: {
      decorations: (state) => key.getState(state)?.placeholders,
      handleKeyDown(view, event) {
        const state = key.getState(view.state);
        if (!state) return false;

        if (!state.active) {
          return (
            event.key === "Tab" &&
            !event.shiftKey &&
            selectNextPlaceholder(view, state.placeholders)
          );
        }

        const setMeta = (meta: Meta) =>
          view.dispatch(view.state.tr.setMeta(key, meta));
        const count = state.items.length;

        switch (event.key) {
          case "ArrowDown":
            setMeta({ index: (state.index + 1) % count });
            return true;
          case "ArrowUp":
            setMeta({ index: (state.index - 1 + count) % count });
            return true;
          case "Enter":
          case "Tab":
            accept(view, state.items[state.index]!, tokens.current);
            return true;
          case "Escape":
            setMeta({ dismiss: true });
            return true;
        }
        return false;
      },
    },
  });
}
