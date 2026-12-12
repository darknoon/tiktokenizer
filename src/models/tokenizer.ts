import { hackModelsRemoveFirstToken } from "./index";
import { get_encoding, encoding_for_model, type Tiktoken } from "tiktoken";
import { oaiEncodings, oaiModels, openSourceModels } from ".";
import { PreTrainedTokenizer, env } from "@xenova/transformers";
import type { z } from "zod";
import { IMAGE_TOKEN, findImages } from "~/utils/images";
import {
  getHuggingfaceSegments,
  getTiktokenSegments,
  type Segment,
} from "~/utils/segments";

export interface TokenizerResult {
  name: string;
  // Array<{ text: string; tokens: { id: number; idx: number }[] }> ?
  tokens: number[];
  segments?: Segment[];
  count: number;
}

export interface Tokenizer {
  name: string;
  /** Special tokens this tokenizer encodes as a single token. */
  specialTokens: string[];
  tokenize(text: string): TokenizerResult;
  /** The text of one token; "\ufffd" where its bytes are not whole characters */
  decode(id: number): string;
  free?(): void;
}

const CL100K_CHAT = {
  encoding: "cl100k_base",
  extra: { "<|im_start|>": 100264, "<|im_end|>": 100265, "<|im_sep|>": 100266 },
} as const;

const O200K_CHAT = {
  encoding: "o200k_base",
  extra: { "<|im_start|>": 200264, "<|im_end|>": 200265, "<|im_sep|>": 200266 },
} as const;

// Chat models get their base encoding extended with the chat special tokens
const CHAT_ENCODINGS: Record<string, typeof CL100K_CHAT | typeof O200K_CHAT> = {
  "gpt-3.5-turbo": CL100K_CHAT,
  "gpt-4": CL100K_CHAT,
  "gpt-4-32k": CL100K_CHAT,
  "gpt-4o": O200K_CHAT,
};

export class TiktokenTokenizer implements Tokenizer {
  private enc: Tiktoken;
  name: string;
  specialTokens = ["<|endoftext|>"];

  constructor(model: z.infer<typeof oaiModels> | z.infer<typeof oaiEncodings>) {
    const isModel = oaiModels.safeParse(model);
    const isEncoding = oaiEncodings.safeParse(model);
    if (isModel.success) {
      if (
        model === "text-embedding-3-small" ||
        model === "text-embedding-3-large"
      ) {
        throw new Error("Model may be too new");
      }

      const chat = CHAT_ENCODINGS[model];
      if (chat) this.specialTokens.push(...Object.keys(chat.extra));

      const enc = chat
        ? get_encoding(chat.encoding, chat.extra)
        : // @ts-expect-error r50k broken?
          encoding_for_model(model);
      this.name = enc.name ?? model;
      this.enc = enc;
    } else if (isEncoding.success) {
      this.enc = get_encoding(isEncoding.data);
      this.name = isEncoding.data;
    } else {
      throw new Error("Invalid model or encoding");
    }
  }

  tokenize(text: string): TokenizerResult {
    const tokens = [...(this.enc?.encode(text, "all") ?? [])];
    return {
      name: this.name,
      tokens,
      segments: getTiktokenSegments(this.enc, text),
      count: tokens.length,
    };
  }

  decode(id: number): string {
    return new TextDecoder().decode(this.enc.decode_single_token_bytes(id));
  }

  free(): void {
    this.enc.free();
  }
}

export class OpenSourceTokenizer implements Tokenizer {
  constructor(private tokenizer: PreTrainedTokenizer, name?: string) {
    this.name = name ?? tokenizer.name;
    const special: string[] = tokenizer.special_tokens ?? [];
    this.specialTokens = [
      ...new Set(
        special.length > 0
          ? special
          : tokenizer.added_tokens.map((token) => token.content)
      ),
    ];
  }

  name: string;
  specialTokens: string[];

  static async load(
    model: z.infer<typeof openSourceModels>
  ): Promise<PreTrainedTokenizer> {
    // use current host as proxy if we're running on the client
    if (typeof window !== "undefined") {
      env.remoteHost = window.location.origin;
    }
    env.remotePathTemplate = "/hf/{model}";
    // Set to false for testing!
    // env.useBrowserCache = false;
    return PreTrainedTokenizer.from_pretrained(model);
  }

  tokenize(text: string): TokenizerResult {
    const tokens = this.tokenizer.encode(text);
    const removeFirstToken = (
      hackModelsRemoveFirstToken.options as string[]
    ).includes(this.name);
    return {
      name: this.name,
      tokens,
      segments: getHuggingfaceSegments(
        this.tokenizer,
        text,
        removeFirstToken,
        tokens
      ),
      count: tokens.length,
    };
  }

  decode(id: number): string {
    return this.tokenizer.decode([id], { skip_special_tokens: false });
  }
}

/**
 * Tokenize text that may hold inline images: the text around each image is
 * tokenized on its own, and each image becomes one position per patch.
 * Images sit between special tokens, so the cuts do not change the tokens.
 */
function tokenizeWithImages(
  tokenize: (text: string) => TokenizerResult,
  text: string
): TokenizerResult {
  const images = findImages(text);
  if (images.length === 0) return tokenize(text);

  const result: TokenizerResult = {
    name: "",
    tokens: [],
    segments: [],
    count: 0,
  };
  const addText = (part: string) => {
    if (!part) return;
    const r = tokenize(part);
    const offset = result.tokens.length;
    result.name = r.name;
    result.tokens.push(...r.tokens);
    for (const s of r.segments ?? []) {
      result.segments!.push({
        text: s.text,
        tokens: s.tokens.map((t) => ({ id: t.id, idx: t.idx + offset })),
      });
    }
  };

  let at = 0;
  for (const image of images) {
    addText(text.slice(at, image.start));
    const offset = result.tokens.length;
    const n = image.columns * image.rows;
    result.tokens.push(...new Array<number>(n).fill(IMAGE_TOKEN));
    result.segments!.push({
      text: text.slice(image.start, image.end),
      tokens: Array.from({ length: n }, (_, i) => ({
        id: IMAGE_TOKEN,
        idx: offset + i,
      })),
      image,
    });
    at = image.end;
  }
  addText(text.slice(at));
  result.count = result.tokens.length;
  return result;
}

function supportImages(tokenizer: Tokenizer): Tokenizer {
  const tokenize = tokenizer.tokenize.bind(tokenizer);
  tokenizer.tokenize = (text) => tokenizeWithImages(tokenize, text);
  return tokenizer;
}

export async function createTokenizer(name: string): Promise<Tokenizer> {
  return supportImages(await createPlainTokenizer(name));
}

async function createPlainTokenizer(name: string): Promise<Tokenizer> {
  const oaiEncoding = oaiEncodings.safeParse(name);
  if (oaiEncoding.success) return new TiktokenTokenizer(oaiEncoding.data);

  const oaiModel = oaiModels.safeParse(name);
  if (oaiModel.success) return new TiktokenTokenizer(oaiModel.data);

  const ossModel = openSourceModels.safeParse(name);
  if (ossModel.success) {
    const tokenizer = await OpenSourceTokenizer.load(ossModel.data);
    return new OpenSourceTokenizer(tokenizer, name);
  }
  throw new Error("Invalid model or encoding");
}
