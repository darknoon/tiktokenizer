import {
  type GetServerSideProps,
  type InferGetServerSidePropsType,
  type NextPage,
} from "next";
import Head from "next/head";
import { useEffect, useMemo, useRef, useState } from "react";
import { Columns, Github, RectangleVertical, Twitter } from "lucide-react";

import BN from "bignumber.js";
import { EncoderSelect } from "~/sections/EncoderSelect";
import { TokenViewer } from "~/sections/TokenViewer";
import { type AllOptions, isValidOption, logprobModels } from "~/models";
import { createTokenizer } from "~/models/tokenizer";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/router";
import { Editor } from "~/components/Editor";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/Select";
import { cn } from "~/utils/cn";
import { perplexity, segmentSurprisals } from "~/utils/perplexity";

const DEFAULT_TEXT =
  "<|im_start|>system<|im_sep|>You are a helpful assistant<|im_end|>" +
  "<|im_start|>user<|im_sep|>I like to eat pizza on Sundays<|im_end|>" +
  "<|im_start|>assistant<|im_sep|>";

// The starting conversation for models whose chat format is not ChatML.
// Inkling: as its chat template renders it, including the "Thinking effort"
// system message the template always adds before the first user message.
// The reply starts with a thinking block because the model expects one: when
// scored without it, `<|content_text|>` after `<|message_model|>` cost 35 bits.
const DEFAULT_TEXTS: Partial<Record<AllOptions, string>> = {
  "thinkingmachines/Inkling-2-Mini":
    "<|message_system|><|content_text|>You are a helpful assistant<|end_message|>" +
    "<|message_system|><|content_text|>Thinking effort level: 0.9<|end_message|>" +
    "<|message_user|><|content_text|>I like to eat pizza on Sundays<|end_message|>" +
    "<|message_model|><|content_thinking|>The user shared a simple personal preference. A short, friendly reply with a follow-up question fits.<|end_message|>" +
    "<|message_model|><|content_text|>Sunday pizza sounds like a great tradition. What do you usually order?<|end_message|>" +
    "<|content_model_end_sampling|>",
};

// Price per prompt token
const PRICING: Record<string, BN> = {
  "gpt-4": BN("0.03").div(1000),
  "gpt-4-1106-preview": BN("0.01").div(1000),
  "gpt-4-32k": BN("0.03").div(1000),
  "gpt-3.5-turbo": BN("0.0010").div(1000),
  "gpt-3.5-instruct": BN("0.0015").div(1000),
};

// "Inkling 2 Mini": the models whose tokens can be scored for perplexity
const LOGPROB_MODEL_NAMES = Object.keys(logprobModels)
  .map((model) => model.replace(/^.*\//, "").replace(/-/g, " "))
  .join(", ");

async function fetchLogprobs(model: string, tokens: number[]) {
  const res = await fetch("/api/logprobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, tokens }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    logprobs?: (number | null)[];
    error?: string;
  };
  if (!res.ok || !body.logprobs) {
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return body.logprobs;
}

/** Surprisal in bits → the probability it stands for, e.g. "12.3%" */
const probability = (bits: string) =>
  `${(2 ** -Number(bits) * 100).toFixed(1)}%`;

/** `value`, once it has stopped changing for `ms`. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

function useQueryParamsState() {
  const router = useRouter();

  const params = useMemo((): AllOptions => {
    return isValidOption(router.query?.model) ? router.query.model : "gpt-4o";
  }, [router.query]);

  const setParams = (model: AllOptions) => {
    router.push({
      pathname: router.pathname,
      query: { model },
    });
  };

  return [params, setParams] as const;
}

const Home: NextPage<
  InferGetServerSidePropsType<typeof getServerSideProps>
> = () => {
  // Hovered token: its segment index, id(s), and where it sits in the wrapper
  const [hover, setHover] = useState<{
    token: string;
    ids: string;
    /** Surprisal, when the token is shaded by perplexity */
    bits: string | null;
    left: number;
    top: number;
  } | null>(null);
  // 1: token ids appear on hover. 2: ids are listed beside the editor.
  const [columns, setColumns] = useState<1 | 2>(1);
  // Hover feedback is off while typing, until the mouse really moves again
  const [typing, setTyping] = useState(false);
  const mouse = useRef({ x: 0, y: 0 });
  const [model, setModel] = useQueryParamsState();

  // Until the user edits, the editor shows the selected model's own starting
  // conversation; after the first edit, switching models keeps their text.
  const [draft, setDraft] = useState<string | null>(null);
  const [seedModel, setSeedModel] = useState(model);
  if (draft === null && seedModel !== model) setSeedModel(model);
  const seed = DEFAULT_TEXTS[seedModel] ?? DEFAULT_TEXT;
  const text = draft ?? seed;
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
  // to the model itself, and needs a model that can be scored.
  const canScore = logprobModels[model] != null;
  const [highlightChoice, setHighlight] = useState<
    "none" | "tokens" | "logprobs"
  >("tokens");
  const highlight =
    highlightChoice === "logprobs" && !canScore ? "tokens" : highlightChoice;
  const ids = tokens?.tokens;
  const settledIds = useDebounced(ids, 600);
  // Only ever ask about, and show scores for, exactly the current tokens
  const scorable = highlight === "logprobs" && ids != null && ids.length >= 2;
  const scores = useQuery({
    queryKey: ["logprobs", model, settledIds],
    queryFn: () => fetchLogprobs(model, settledIds ?? []),
    enabled: scorable && settledIds === ids,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const logprobs =
    scorable && settledIds === ids && scores.data?.length === ids.length
      ? scores.data
      : undefined;
  const scoreError =
    scorable && settledIds === ids && scores.error instanceof Error
      ? scores.error.message
      : undefined;
  const surprisals = useMemo(
    () =>
      logprobs && tokens?.segments
        ? segmentSurprisals(tokens.segments, logprobs)
        : undefined,
    [logprobs, tokens]
  );

  return (
    <>
      <Head>
        <title>Tiktokenizer</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <main
        className={cn(
          "mx-auto flex min-h-screen flex-col gap-4 p-8",
          columns === 1 ? "max-w-[900px]" : "max-w-[1400px]"
        )}
      >
        {/* Always one line: when space runs out the model name truncates and
            the price and score status drop out */}
        <div className="flex items-center justify-between gap-4 whitespace-nowrap text-sm">
          <h1 className="shrink-0 font-semibold">Tiktokenizer</h1>

          <div className="flex min-w-0 items-center gap-4">
            <p className="flex shrink-0 items-baseline gap-1">
              <span className="font-semibold tabular-nums">{tokenCount}</span>
              <span className="text-slate-500">tokens</span>
              {pricing != null && (
                <span className="hidden tabular-nums text-slate-400 md:inline">
                  · ${pricing.multipliedBy(tokenCount).toFixed()}
                </span>
              )}
              {logprobs != null ? (
                <span className="hidden tabular-nums text-slate-500 sm:inline">
                  · ppl {perplexity(logprobs)?.toFixed(1) ?? "–"}
                </span>
              ) : scoreError != null ? (
                <span
                  className="hidden text-red-600 sm:inline"
                  title={scoreError}
                >
                  · logprobs failed
                </span>
              ) : (
                scorable && (
                  <span className="hidden text-slate-500 sm:inline">
                    · scoring…
                  </span>
                )
              )}
            </p>

            <Select
              value={highlight}
              onValueChange={(v) => setHighlight(v as typeof highlight)}
            >
              <SelectTrigger
                aria-label="Highlight"
                title={
                  canScore
                    ? undefined
                    : `Logprobs are only for: ${LOGPROB_MODEL_NAMES}`
                }
                className="h-9 w-auto shrink-0 gap-2 border-slate-200"
              >
                <span className="hidden text-slate-500 sm:inline">
                  Highlight
                </span>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="tokens">Tokens</SelectItem>
                <SelectItem
                  value="logprobs"
                  disabled={!canScore}
                  title={`Only for: ${LOGPROB_MODEL_NAMES}`}
                >
                  Logprobs
                </SelectItem>
              </SelectContent>
            </Select>

            <div className="flex h-9 shrink-0 items-center rounded-md border border-slate-200 p-0.5">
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
                  className={cn(
                    "flex h-full items-center rounded px-2 text-slate-400 hover:text-slate-700",
                    columns === n && "bg-slate-200 text-slate-900"
                  )}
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
            const el = (e.target as HTMLElement).closest("[data-token]");
            const token = el?.getAttribute("data-token");
            const rect = el?.getClientRects()[0];
            if (!el || !rect || !token || !/^\d+$/.test(token)) {
              return setHover(null);
            }
            const box = e.currentTarget.getBoundingClientRect();
            setHover({
              token,
              ids: el.getAttribute("data-ids") ?? el.textContent ?? "",
              bits: el.getAttribute("data-bits"),
              left: rect.left - box.left,
              top: rect.top - box.top,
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
          }}
        >
          {hover != null && !typing && (
            <style>{`[data-token="${hover.token}"]{outline:2px solid rgb(15 23 42);outline-offset:-1px;border-radius:2px}`}</style>
          )}

          {/* A separate element: positioning the token spans themselves would
              paint their backgrounds over the text caret */}
          {hover != null &&
            !typing &&
            (columns === 1 || highlight === "logprobs") && (
              <div
                className="pointer-events-none absolute z-10 -mt-1 -translate-y-full whitespace-nowrap rounded bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-white"
                style={{ left: hover.left, top: hover.top }}
              >
                {hover.ids}
                {hover.bits != null &&
                  ` · ${hover.bits} bits · p ${probability(hover.bits)}`}
              </div>
            )}

          <Editor
            // Remounts only to load another model's starting text
            key={seed}
            defaultValue={seed}
            onChange={setDraft}
            segments={tokens?.segments}
            values={surprisals}
            colors={highlight !== "none"}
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
        <div className="flex justify-between text-center md:mt-6">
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
