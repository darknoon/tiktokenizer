import {
  type GetServerSideProps,
  type InferGetServerSidePropsType,
  type NextPage,
} from "next";
import Head from "next/head";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Columns,
  Github,
  RectangleVertical,
  Twitter,
  Loader2,
} from "lucide-react";

import BN from "bignumber.js";
import { EncoderSelect } from "~/sections/EncoderSelect";
import { TokenViewer } from "~/sections/TokenViewer";
import {
  type AllOptions,
  isValidOption,
  logprobModels,
  modelName,
} from "~/models";
import { createTokenizer } from "~/models/tokenizer";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/router";
import { Editor } from "~/components/Editor";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/Popover";
import { cn } from "~/utils/cn";
import type { InlineImage } from "~/utils/images";
import { ROLE_CLASS, lossWeight, segmentRoles } from "~/utils/roles";
import { keepPrefix, perplexity, segmentSurprisals } from "~/utils/perplexity";
import { exampleText, examplesFor, formatOf } from "~/utils/examples";

const DEFAULT_EXAMPLE = "Chat";

// A number in the toolbar: digits of equal width, right-aligned in a slot wide
// enough for its largest value ("1,000,000" tokens)
const NUMBER = "inline-block text-right font-semibold tabular-nums";

const formatPerplexity = (ppl: number | null) =>
  ppl == null
    ? "–"
    : ppl >= 99999.5
    ? ppl.toExponential(1)
    : ppl.toLocaleString("en-US", {
        minimumFractionDigits: ppl < 1000 ? 1 : 0,
        maximumFractionDigits: ppl < 1000 ? 1 : 0,
      });

// Every toolbar control: plain text or an icon, with only a hover background
const ITEM =
  "flex h-8 shrink-0 items-center gap-1 rounded-md px-2 hover:bg-slate-100 hover:text-slate-900";

// Price per prompt token
const PRICING: Record<string, BN> = {
  "gpt-4": BN("0.03").div(1000),
  "gpt-4-1106-preview": BN("0.01").div(1000),
  "gpt-4-32k": BN("0.03").div(1000),
  "gpt-3.5-turbo": BN("0.0010").div(1000),
  "gpt-3.5-instruct": BN("0.0015").div(1000),
};

// The models whose tokens can be scored for perplexity
const LOGPROB_MODEL_NAMES = (Object.keys(logprobModels) as AllOptions[])
  .map(modelName)
  .join(", ");

async function fetchLogprobs(
  model: string,
  tokens: number[],
  images: InlineImage[]
) {
  const res = await fetch("/api/logprobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      tokens,
      images: images.map((image) => ({
        format: image.format,
        data: image.data,
        positions: image.columns * image.rows,
      })),
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    logprobs?: (number | null)[];
    /** Per token: the likeliest tokens at its position, as [id, logprob] */
    top?: ([number, number][] | null)[];
    error?: string;
  };
  if (!res.ok || !body.logprobs || !body.top) {
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return { logprobs: body.logprobs, top: body.top };
}

/** A token's text with its whitespace made visible */
const visible = (text: string) =>
  text
    .replace(/ /g, "\u22c5")
    .replace(/\t/g, "\u2192")
    .replace(/\n/g, "\u21b5");

const percent = (logprob: number) => {
  const p = Math.exp(logprob) * 100;
  return `${p >= 10 ? p.toFixed(0) : p >= 0.1 ? p.toFixed(1) : "<0.1"}%`;
};

/** `value`, once it has stopped changing for `ms`. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * Like useState, but kept in localStorage across reloads. The stored value is
 * read after mount, so the server render and hydration use `initial`.
 */
function useStoredState<T>(key: string, initial: T) {
  const [value, setValue] = useState(initial);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const raw = localStorage.getItem(key);
    if (raw != null) {
      try {
        setValue(JSON.parse(raw) as T);
      } catch {
        // Unreadable: keep the default
      }
    }
    setLoaded(true);
  }, [key]);
  useEffect(() => {
    if (loaded) localStorage.setItem(key, JSON.stringify(value));
  }, [key, value, loaded]);
  return [value, setValue] as const;
}

const TEXT_KEY = "tiktokenizer:text";

/**
 * A setting kept in the URL, so a reload or a shared link keeps it. Left out
 * of the URL while it has its default value.
 */
function useUrlSetting<T extends string>(
  name: string,
  fallback: T,
  valid: (value: unknown) => value is T
) {
  const router = useRouter();
  const raw = router.query[name];
  const value = valid(raw) ? raw : fallback;
  const setValue = (next: T) => {
    const query = { ...router.query };
    if (next === fallback) delete query[name];
    else query[name] = next;
    void router.replace({ pathname: router.pathname, query }, undefined, {
      shallow: true,
    });
  };
  return [value, setValue] as const;
}

const oneOf =
  <T extends string>(...values: T[]) =>
  (value: unknown): value is T =>
    values.includes(value as T);

/** An on/off setting in the URL, as 1 or 0 */
function useUrlFlag(name: string, fallback: boolean) {
  const [value, setValue] = useUrlSetting(
    name,
    fallback ? "1" : "0",
    oneOf("0", "1")
  );
  return [value === "1", (on: boolean) => setValue(on ? "1" : "0")] as const;
}

function tokenOutline(token: string, newlines: number[]) {
  const piece = `[data-token="${token}"]`;
  const marks = newlines.map((at) => `[data-newline="${at}"]`).join(",");
  const line = "rgb(15 23 42)";
  return `
    ${piece} {
      --left: 0px;
      --right: 0px;
      border-radius: 2px;
      box-shadow: inset 0 2px ${line}, inset 0 -2px ${line},
        inset var(--left) 0 ${line}, inset calc(-1 * var(--right)) 0 ${line};
    }
    ${piece}:first-child, :not(${piece}) + ${piece} { --left: 2px; }
    ${piece}:not(:has(+ ${piece})) { --right: 2px; }
    ${piece}:has(+ ${piece}) { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    ${piece} + ${piece} { border-top-left-radius: 0; border-bottom-left-radius: 0; }
    ${
      marks || "not-a-tag"
    } { outline: 2px solid ${line}; outline-offset: -1px; border-radius: 2px; }
  `;
}

const MENU_ITEM =
  "flex w-full items-center gap-2 whitespace-nowrap rounded px-2 py-1.5 text-left hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent";

const Home: NextPage<
  InferGetServerSidePropsType<typeof getServerSideProps>
> = () => {
  // Hovered token: its segment index and where it sits in the wrapper
  const [hover, setHover] = useState<{
    token: string;
    left: number;
    top: number;
    bottom: number;
    /** Too close to the top of the window for a tooltip above it */
    below: boolean;
    /** In an image: the patch under the pointer, and its size on screen */
    cell?: { row: number; column: number; size: number };
  } | null>(null);
  // 1: token ids appear on hover. 2: ids are listed beside the editor.
  const [columnSetting, setColumnSetting] = useUrlSetting(
    "columns",
    "1",
    oneOf("1", "2")
  );
  const columns = columnSetting === "2" ? 2 : 1;
  const setColumns = (n: 1 | 2) => setColumnSetting(n === 2 ? "2" : "1");
  // Hover feedback is off while typing, until the mouse really moves again
  const [typing, setTyping] = useState(false);
  const mouse = useRef({ x: 0, y: 0 });
  const [model, setModel] = useUrlSetting("model", "gpt-4o", isValidOption);

  // The editor shows an example, written in the selected model's chat format.
  // Until the user edits it, switching models reloads it in the new format;
  // after the first edit, switching models keeps their text.
  const [example, setExample] = useStoredState("tiktokenizer:example", {
    name: DEFAULT_EXAMPLE,
    loads: 0,
  });
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [seedModel, setSeedModel] = useState(model);
  if (draft === null && seedModel !== model) setSeedModel(model);
  const seedFormat = formatOf(seedModel);
  const seed =
    exampleText(example.name, seedFormat) ??
    exampleText(DEFAULT_EXAMPLE, seedFormat) ??
    "";
  const text = draft ?? seed;

  // Edited text survives a reload. An example that was only loaded is not
  // saved, so it still follows model switches.
  // `?text=/traces/name.txt` opens a file from this server instead, and leaves
  // the saved text alone.
  const [draftLoaded, setDraftLoaded] = useState(false);
  useEffect(() => {
    const path = new URLSearchParams(window.location.search).get("text");
    if (path != null && /^\/[^/\\]/.test(path)) {
      const show = (text: string) => {
        setDraft(text);
        setExample((e) => ({ ...e, loads: e.loads + 1 }));
      };
      fetch(path)
        .then((res) =>
          res.ok ? res.text() : Promise.reject(new Error(String(res.status)))
        )
        .then(show)
        .catch((error) => show(`Could not load ${path}: ${String(error)}`));
      return;
    }
    const saved = localStorage.getItem(TEXT_KEY);
    if (saved != null) {
      setDraft(saved);
      setExample((e) => ({ ...e, loads: e.loads + 1 })); // remount the editor
    }
    setDraftLoaded(true);
  }, [setExample]);
  useEffect(() => {
    if (!draftLoaded) return;
    try {
      if (draft == null) localStorage.removeItem(TEXT_KEY);
      else localStorage.setItem(TEXT_KEY, draft);
    } catch {
      // Over the storage quota (inline images are large): not saved
      localStorage.removeItem(TEXT_KEY);
    }
  }, [draft, draftLoaded]);

  const [whitespace, setWhitespace] = useUrlFlag("whitespace", true);
  // Logprobs mode: leave tokens SFT does not train on unshaded, and out of
  // the perplexity
  const [trainedOnly, setTrainedOnly] = useUrlFlag("trainedOnly", true);
  const tokenizer = useQuery({
    queryKey: [model],
    queryFn: ({ queryKey: [model] }) => createTokenizer(model!),
  });

  const tokens = useMemo(
    () => tokenizer.data?.tokenize(text),
    [tokenizer.data, text]
  );
  const tokenCount =
    tokens?.segments?.reduce((sum, s) => sum + s.tokens.length, 0) ?? 0;
  const pricing = PRICING[model];

  // What the token backgrounds show. "none" still styles special tokens and
  // draws message cards. "logprobs" shades each token by how surprising it is
  // to the model itself, and needs a model that can be scored. "roles"
  // colours each token by the role of its message.
  const canScore = logprobModels[model] != null;
  const [highlightChoice, setHighlight] = useUrlSetting(
    "view",
    "tokens",
    oneOf("none", "tokens", "roles", "logprobs")
  );
  const highlight =
    highlightChoice === "logprobs" && !canScore ? "tokens" : highlightChoice;
  const ids = tokens?.tokens;
  const settledIds = useDebounced(ids, 600);
  // Only ever ask about, and show scores for, exactly the current tokens
  const scorable = highlight === "logprobs" && ids != null && ids.length >= 2;
  const scores = useQuery({
    queryKey: ["logprobs", model, settledIds],
    queryFn: () =>
      fetchLogprobs(
        model,
        settledIds ?? [],
        (tokens?.segments ?? []).flatMap((s) => (s.image ? [s.image] : []))
      ),
    enabled: scorable && settledIds === ids,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const logprobs =
    scorable &&
    settledIds === ids &&
    scores.data?.logprobs.length === ids.length
      ? scores.data.logprobs
      : undefined;
  const top = logprobs ? scores.data?.top : undefined;
  // While an edit is being scored, the tokens before it keep their scores
  const [lastScored, setLastScored] = useState<{
    model: AllOptions;
    ids: number[];
    logprobs: (number | null)[];
  }>();
  useEffect(() => {
    if (logprobs && ids) setLastScored({ model, ids, logprobs });
  }, [logprobs, ids, model]);
  const shownLogprobs = useMemo(
    () =>
      logprobs ??
      (scorable && lastScored?.model === model
        ? keepPrefix(lastScored.ids, lastScored.logprobs, ids)
        : undefined),
    [logprobs, scorable, lastScored, model, ids]
  );
  const scoreError =
    scorable && settledIds === ids && scores.error instanceof Error
      ? scores.error.message
      : undefined;
  const surprisals = useMemo(
    () =>
      shownLogprobs && tokens?.segments
        ? segmentSurprisals(tokens.segments, shownLogprobs)
        : undefined,
    [shownLogprobs, tokens]
  );

  // The role of each token's message, and so whether SFT trains on it
  const roles = useMemo(
    () => (tokens?.segments ? segmentRoles(tokens.segments) : undefined),
    [tokens]
  );
  const masked = highlight === "logprobs" && trainedOnly && roles != null;
  const colors = useMemo(
    () =>
      highlight === "roles"
        ? roles?.map((role) => (role ? ROLE_CLASS[role] : null)) ?? false
        : highlight === "tokens",
    [highlight, roles]
  );
  const shownSurprisals = useMemo(
    () =>
      masked
        ? surprisals?.map((bits, i) =>
            lossWeight(roles![i]!) > 0 ? bits : null
          )
        : surprisals,
    [masked, surprisals, roles]
  );
  const shownPerplexity = useMemo(() => {
    if (!logprobs) return null;
    if (!masked || !tokens?.segments) return perplexity(logprobs);
    const trained = logprobs.map(() => false);
    tokens.segments.forEach((segment, i) => {
      if (lossWeight(roles![i]!) > 0)
        for (const { idx } of segment.tokens) trained[idx] = true;
    });
    return perplexity(logprobs.map((lp, idx) => (trained[idx] ? lp : null)));
  }, [logprobs, masked, tokens, roles]);

  // Where each segment starts in the text, to find the token under a newline
  const segmentStarts = useMemo(() => {
    let offset = 0;
    return (tokens?.segments ?? []).map((s) => {
      const start = offset;
      offset += s.text.length;
      return start;
    });
  }, [tokens]);
  const segmentAt = (offset: number) => {
    const i = segmentStarts.findIndex(
      (start, i) => offset < start + tokens!.segments![i]!.text.length
    );
    return i < 0 ? null : String(i);
  };

  // Everything the tooltip and outline show for the hovered token
  const hovered = useMemo(() => {
    const i = Number(hover?.token);
    const segment = hover ? tokens?.segments?.[i] : undefined;
    const first = segment?.tokens[0];
    if (!segment || !first) return null;

    if (segment.image) {
      const { columns, rows } = segment.image;
      const cell = hover?.cell;
      return {
        ids: [],
        bits: null,
        role: roles?.[i] ?? null,
        newlines: [],
        alternatives: [],
        image: {
          ...segment.image,
          positions: columns * rows,
          // The patch's position in the sequence, counting from 0
          position: cell ? first.idx + cell.row * columns + cell.column : null,
        },
      };
    }

    const start = segmentStarts[i] ?? 0;
    const newlines = [...segment.text]
      .map((char, at) => (char === "\n" ? start + at : -1))
      .filter((at) => at >= 0);

    // The alternatives are for the segment's first token
    const actual = logprobs?.[first.idx];
    const alternatives = (top?.[first.idx] ?? []).map(([id, logprob]) => ({
      id,
      logprob,
      text: tokenizer.data?.decode(id) ?? String(id),
      actual: id === first.id,
    }));
    if (
      alternatives.length > 0 &&
      actual != null &&
      !alternatives.some((alt) => alt.actual)
    ) {
      alternatives.push({
        id: first.id,
        logprob: actual,
        text: tokenizer.data?.decode(first.id) ?? String(first.id),
        actual: true,
      });
    }
    return {
      ids: segment.tokens.map((t) => t.id),
      bits: surprisals?.[i] ?? null,
      role: roles?.[i] ?? null,
      newlines,
      alternatives,
      image: null,
    };
  }, [
    hover,
    tokens,
    segmentStarts,
    surprisals,
    roles,
    logprobs,
    top,
    tokenizer.data,
  ]);

  return (
    <>
      <Head>
        <title>Tiktokenizer</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <main
        className={cn(
          "mx-auto flex min-h-screen flex-col gap-2 px-8 pb-8",
          columns === 1 ? "max-w-[900px]" : "max-w-[1400px]"
        )}
      >
        {/* Always one line: when space runs out the model name truncates and
            the price and score status drop out */}
        <div className="sticky top-0 z-20 flex items-center justify-between gap-4 whitespace-nowrap bg-white py-4 text-sm">
          <h1 className="shrink-0 font-semibold">Tiktokenizer</h1>

          <div className="flex min-w-0 items-center gap-2">
            {/* Fixed-width number slots, so nothing moves as the counts change;
                perplexity comes first so that showing it moves nothing either */}
            {highlight === "logprobs" && (
              <p className="hidden shrink-0 sm:block" title={scoreError}>
                <span
                  className={cn(
                    NUMBER,
                    "min-w-[7ch]",
                    scoreError != null && "text-red-600"
                  )}
                >
                  {logprobs != null ? (
                    formatPerplexity(shownPerplexity)
                  ) : scoreError != null ? (
                    "failed"
                  ) : scorable ? (
                    <Loader2
                      size={14}
                      role="status"
                      aria-label="Calculating perplexity"
                      className="inline-block animate-spin align-[-2px] text-slate-500"
                    />
                  ) : (
                    "–"
                  )}
                </span>{" "}
                <span className="text-slate-500">ppl</span>
              </p>
            )}
            <p className="shrink-0">
              <span className={cn(NUMBER, "min-w-[9ch]")}>
                {tokenCount.toLocaleString("en-US")}
              </span>{" "}
              <span className="text-slate-500">tokens</span>
            </p>
            {pricing != null && (
              <p className="hidden shrink-0 tabular-nums text-slate-500 md:block">
                ${pricing.multipliedBy(tokenCount).toFixed()}
              </p>
            )}

            <Popover open={examplesOpen} onOpenChange={setExamplesOpen}>
              <PopoverTrigger asChild>
                <button type="button" className={ITEM}>
                  Examples
                  <ChevronDown size={14} className="opacity-50" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-44 p-1 text-sm">
                {examplesFor(formatOf(model)).map(({ name }) => (
                  <button
                    key={name}
                    type="button"
                    className={MENU_ITEM}
                    onClick={() => {
                      // Replaces the editor's text, edited or not
                      setExample((e) => ({ name, loads: e.loads + 1 }));
                      setSeedModel(model);
                      setDraft(null);
                      setExamplesOpen(false);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </PopoverContent>
            </Popover>

            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="View"
                  className={cn(ITEM, "justify-between capitalize")}
                >
                  <span className="min-w-[8ch]">{highlight}</span>
                  <ChevronDown size={14} className="opacity-50" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-auto min-w-[12rem] p-1 text-sm"
              >
                <p className="px-2 py-1 text-xs text-slate-500">Highlight</p>
                {(["none", "tokens", "roles", "logprobs"] as const).map(
                  (value) => {
                    const disabled = value === "logprobs" && !canScore;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={highlight === value}
                        disabled={disabled}
                        title={
                          disabled
                            ? `Only for: ${LOGPROB_MODEL_NAMES}`
                            : undefined
                        }
                        className={MENU_ITEM}
                        onClick={() => setHighlight(value)}
                      >
                        <Check
                          size={14}
                          className={cn(highlight !== value && "invisible")}
                        />
                        <span className="capitalize">{value}</span>
                      </button>
                    );
                  }
                )}
                <hr className="my-1 border-slate-200" />
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={whitespace}
                  className={MENU_ITEM}
                  onClick={() => setWhitespace(!whitespace)}
                >
                  <Check size={14} className={cn(!whitespace && "invisible")} />
                  Show whitespace
                </button>
                {highlight === "logprobs" && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={trainedOnly}
                    className={MENU_ITEM}
                    onClick={() => setTrainedOnly(!trainedOnly)}
                  >
                    <Check
                      size={14}
                      className={cn(!trainedOnly && "invisible")}
                    />
                    Shade trained tokens only
                  </button>
                )}
              </PopoverContent>
            </Popover>

            <div className="flex shrink-0 items-center">
              {([1, 2] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  title={
                    n === 1
                      ? "One column: token ids on hover"
                      : "Two columns: token ids beside the text"
                  }
                  aria-pressed={columns === n}
                  onClick={() => setColumns(n)}
                  className={cn(ITEM, columns !== n && "text-slate-400")}
                >
                  {n === 1 ? (
                    <RectangleVertical size={16} />
                  ) : (
                    <Columns size={16} />
                  )}
                </button>
              ))}
            </div>

            <EncoderSelect
              value={model}
              isLoading={tokenizer.isFetching}
              onChange={setModel}
            />
          </div>
        </div>

        {/* Hovering a token outlines it in both the editor and the id list */}
        <div
          className={cn(
            "relative grid flex-1 gap-4",
            columns === 2 && "md:grid-cols-2"
          )}
          onMouseOver={(e) => {
            // Images track the patch under the pointer on mouse move
            if ((e.target as HTMLElement).closest(".image-grid")) return;
            // A newline mark stands for the token that holds its "\n"
            const mark = (e.target as HTMLElement).closest("[data-newline]");
            const el =
              mark ?? (e.target as HTMLElement).closest("[data-token]");
            const token = mark
              ? segmentAt(Number(mark.getAttribute("data-newline")))
              : el?.getAttribute("data-token");
            // A token can be several adjacent spans: measure from the first
            let first = el;
            for (
              let prev = el?.previousElementSibling;
              token != null && prev?.getAttribute("data-token") === token;
              prev = prev.previousElementSibling
            ) {
              first = prev;
            }
            const rect = first?.getClientRects()[0];
            if (!el || !rect || !token || !/^\d+$/.test(token)) {
              return setHover(null);
            }
            const box = e.currentTarget.getBoundingClientRect();
            setHover({
              token,
              left: rect.left - box.left,
              top: rect.top - box.top,
              bottom: rect.bottom - box.top,
              below: rect.top < 220,
            });
          }}
          onMouseLeave={() => setHover(null)}
          onKeyDown={() => setTyping(true)}
          onMouseMove={(e) => {
            // Text reflowing under a resting pointer also fires mouse events
            const { x, y } = mouse.current;
            if (e.clientX === x && e.clientY === y) return;
            mouse.current = { x: e.clientX, y: e.clientY };
            setTyping(false);

            const grid = (e.target as HTMLElement).closest<HTMLElement>(
              ".image-grid"
            );
            const token = grid?.dataset.token;
            if (!grid || token == null) return;
            const columns = Number(grid.dataset.columns);
            const rows = Number(grid.dataset.rows);
            const rect = grid.getBoundingClientRect();
            const size = rect.width / columns;
            const clamp = (n: number, max: number) =>
              Math.min(max - 1, Math.max(0, Math.floor(n)));
            const column = clamp((e.clientX - rect.left) / size, columns);
            const row = clamp((e.clientY - rect.top) / size, rows);
            const box = e.currentTarget.getBoundingClientRect();
            const top = rect.top + row * size;
            setHover((h) =>
              h?.token === token &&
              h.cell?.row === row &&
              h.cell.column === column
                ? h
                : {
                    token,
                    left: rect.left - box.left + column * size,
                    top: top - box.top,
                    bottom: top - box.top + size,
                    below: top < 220,
                    cell: { row, column, size },
                  }
            );
          }}
        >
          {/* Other decorations (whitespace marks, placeholders) split a token
              into several adjacent spans, so the outline is drawn as inset
              shadows: top and bottom on every piece, the sides only on the
              first and last */}
          {hover != null && !typing && (
            <style>{tokenOutline(hover.token, hovered?.newlines ?? [])}</style>
          )}
          {hover?.cell != null && !typing && (
            <div
              className="pointer-events-none absolute z-10 bg-slate-900/20 ring-2 ring-slate-900"
              style={{
                left: hover.left,
                top: hover.top,
                width: hover.cell.size,
                height: hover.cell.size,
              }}
            />
          )}

          {/* A separate element: positioning the token spans themselves would
              paint their backgrounds over the text caret */}
          {hover != null &&
            hovered != null &&
            !typing &&
            (columns === 1 || highlight === "logprobs") && (
              <div
                className={cn(
                  "pointer-events-none absolute z-10 whitespace-nowrap rounded bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-white",
                  hover.below ? "mt-1" : "-mt-1 -translate-y-full"
                )}
                style={{
                  left: hover.left,
                  top: hover.below ? hover.bottom : hover.top,
                }}
              >
                {hovered.image
                  ? [
                      hovered.image.position != null &&
                        `position ${hovered.image.position.toLocaleString(
                          "en-US"
                        )} · patch ${hover.cell!.column + 1},${
                          hover.cell!.row + 1
                        }`,
                      `${hovered.image.columns}×${hovered.image.rows} patches`,
                      `${hovered.image.width}×${hovered.image.height} px`,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : hovered.ids.join(", ")}
                {hovered.role != null &&
                  ` · ${hovered.role} · w ${lossWeight(hovered.role)}`}
                {hovered.bits != null &&
                  ` · ${hovered.bits.toFixed(2)} bits · p ${percent(
                    -hovered.bits * Math.LN2
                  )}`}
                {/* What the model expected here: its likeliest tokens, and
                    the actual one if it is not among them */}
                {hovered.alternatives.length > 0 && (
                  <table className="mt-1 border-t border-slate-700">
                    <tbody>
                      {hovered.alternatives.map((alt) => (
                        <tr
                          key={alt.id}
                          className={cn(!alt.actual && "text-slate-400")}
                        >
                          <td className="pr-3 text-right tabular-nums">
                            {percent(alt.logprob)}
                          </td>
                          <td>{visible(alt.text)}</td>
                          <td className="pl-3">{alt.actual && "←"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

          <Editor
            // Remounts only to load an example
            key={`${example.loads}:${seed}`}
            defaultValue={text}
            onChange={setDraft}
            segments={tokens?.segments}
            values={shownSurprisals}
            // In logprobs mode tokens are plain until their scores arrive
            colors={colors}
            whitespace={whitespace}
            specialTokens={tokenizer.data?.specialTokens ?? []}
          />

          {columns === 2 && <TokenViewer segments={tokens?.segments} />}
        </div>

        <style jsx>
          {`
            .diagram-link:hover > span {
              margin-left: 0;
            }

            .diagram-link > svg {
              opacity: 0;
              transform: scale(0.8);
            }
            .diagram-link:hover > svg {
              opacity: 1;
              transform: scale(1);
            }
          `}
        </style>
        <div className="mt-2 flex justify-between text-center md:mt-6">
          <p className=" text-sm text-slate-400">
            Built by{" "}
            <a
              target="_blank"
              rel="noreferrer"
              className="text-slate-800"
              href="https://duong.dev"
            >
              dqbd
            </a>
            . Created with the generous help from{" "}
            <a
              target="_blank"
              rel="noreferrer"
              className="diagram-link text-slate-800"
              href="https://diagram.com"
            >
              <svg
                width="20"
                height="20"
                className="inline-flex align-top transition-all"
                viewBox="0 0 20 20"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M10 20C15.5228 20 20 15.5228 20 10C20 4.47715 15.5228 0 10 0C4.47715 0 0 4.47715 0 10C0 15.5228 4.47715 20 10 20ZM10.9969 16.8033C14.3214 16.3204 16.875 13.4584 16.875 10C16.875 6.5416 14.3214 3.67963 10.9969 3.19674C10.7004 3.15368 10.5521 3.13215 10.3988 3.19165C10.2758 3.23941 10.1459 3.35182 10.0809 3.46672C10 3.60986 10 3.78158 10 4.125V15.875C10 16.2184 10 16.3901 10.0809 16.5333C10.1459 16.6482 10.2758 16.7606 10.3988 16.8084C10.5521 16.8679 10.7004 16.8463 10.9969 16.8033Z"
                  fill="currentColor"
                />
              </svg>{" "}
              <span className="ml-[-23px] transition-all">Diagram.</span>
            </a>
          </p>

          <div className="flex items-center gap-4">
            <a
              target="_blank"
              rel="noreferrer"
              className="text-slate-800"
              href="https://github.com/dqbd/tiktokenizer"
            >
              <Github />
            </a>
            <a
              target="_blank"
              rel="noreferrer"
              className="text-slate-800"
              href="https://twitter.com/__dqbd"
            >
              <Twitter />
            </a>
          </div>
        </div>
      </main>
    </>
  );
};

export const getServerSideProps: GetServerSideProps = async (context) => {
  return { props: { query: context.query } };
};

export default Home;
