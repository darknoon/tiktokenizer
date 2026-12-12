import { type Tiktoken } from "tiktoken";
import Graphemer from "graphemer";
import { type PreTrainedTokenizer } from "@xenova/transformers";
import type { InlineImage } from "./images";

const textDecoder = new TextDecoder();
const graphemer = new Graphemer();

export type Segment = {
  text: string;
  tokens: { id: number; idx: number }[];
  /** An inline image: `text` is its data URI, one token per patch */
  image?: InlineImage;
};

export function getTiktokenSegments(
  encoder: Tiktoken,
  inputText: string
): Segment[] {
  const tokens = encoder.encode(inputText, "all");
  const segments: { text: string; tokens: { id: number; idx: number }[] }[] =
    [];

  let byteAcc: number[] = [];
  let tokenAcc: { id: number; idx: number }[] = [];
  let inputGraphemes = graphemer.splitGraphemes(inputText);

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx]!;
    byteAcc.push(...encoder.decode_single_token_bytes(token));
    tokenAcc.push({ id: token, idx });

    const segmentText = textDecoder.decode(new Uint8Array(byteAcc));
    const graphemes = graphemer.splitGraphemes(segmentText);

    if (graphemes.every((item, idx) => inputGraphemes[idx] === item)) {
      segments.push({ text: segmentText, tokens: tokenAcc });

      byteAcc = [];
      tokenAcc = [];
      inputGraphemes = inputGraphemes.slice(graphemes.length);
    }
  }

  return segments;
}

export function getHuggingfaceSegments(
  tokenizer: PreTrainedTokenizer,
  inputText: string,
  removeFirstToken = false,
  encoded?: number[]
): Segment[] {
  const tokens = encoded ? [...encoded] : tokenizer.encode(inputText);
  if (removeFirstToken) {
    // remove first token, which is always <s> if we're on llama2
    tokens.shift();
  }

  const segments: { text: string; tokens: { id: number; idx: number }[] }[] =
    [];

  const inputGraphemes = graphemer.splitGraphemes(inputText);
  let matched = 0; // graphemes of the input already in a segment
  const tokenStrs = tokenizer.model.convert_ids_to_tokens(tokens);

  // A segment's text is what its tokens add to the text decoded so far.
  // Decoding from the last finished token (as context) instead of from the
  // start gives the same difference, without the cost growing with the text.
  let startTokenIdx = 0;
  let prev = tokenizer.decoder(tokenStrs.slice(0, 1));
  let tokenAcc: { id: number; idx: number }[] = [];

  for (let idx = 0; idx < tokens.length; idx++) {
    tokenAcc.push({ id: tokens[idx]!, idx });

    const curr = tokenizer.decoder(tokenStrs.slice(startTokenIdx, idx + 1));

    const segmentText = prev === curr ? curr : curr.slice(prev.length);
    const graphemes = graphemer.splitGraphemes(segmentText);

    if (graphemes.every((item, i) => inputGraphemes[matched + i] === item)) {
      segments.push({ text: segmentText, tokens: tokenAcc });

      tokenAcc = [];
      startTokenIdx = idx;
      prev = tokenizer.decoder(tokenStrs.slice(idx, idx + 1));
      matched += graphemes.length;
    }
  }

  return segments;
}
