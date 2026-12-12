import { spawn } from "child_process";
import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import { logprobModels } from "~/models";

const TIMEOUT_SECONDS = 120; // the first run also installs the Python package

// Environment overrides for the Tinker `base_model` ids in logprobModels
const overrides: Record<string, string | undefined> = {
  "thinkingmachines/Inkling-2-Mini": process.env.TINKER_MODEL_INKLING_2_MINI,
};
const tinkerModels: Record<string, string | undefined> = logprobModels;

const requestSchema = z.object({
  model: z.enum(Object.keys(logprobModels) as [string, ...string[]]),
  // -1 marks an image position; each image is a run of them, in order
  tokens: z.number().int().min(-1).array().min(2).max(65536),
  images: z
    .object({
      format: z.enum(["png", "jpeg"]),
      data: z.string(),
      positions: z.number().int().positive(),
    })
    .array()
    .default([]),
});

// Inline images make requests large
export const config = { api: { bodyParser: { sizeLimit: "64mb" } } };

const resultSchema = z.union([
  z.object({
    logprobs: z.number().nullable().array(),
    /** Per token: the likeliest tokens at its position, as [id, logprob] */
    top: z.tuple([z.number(), z.number()]).array().nullable().array(),
  }),
  z.object({ error: z.string() }),
]);

/**
 * Tinker only exposes prompt log-probabilities through its Python SDK, so
 * this runs scripts/logprobs.py: request on stdin, one line of JSON back.
 * The script reads TINKER_API_KEY from the server's environment.
 */
function score(request: z.infer<typeof requestSchema>) {
  return new Promise<z.infer<typeof resultSchema>>((resolve) => {
    const child = spawn("uv", ["run", "--quiet", "scripts/logprobs.py"], {
      timeout: TIMEOUT_SECONDS * 1000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdin.on("error", () => undefined); // the exit is reported below
    child.on("error", (error: NodeJS.ErrnoException) =>
      resolve({
        error: error.code === "ENOENT" ? "uv is not installed" : error.message,
      })
    );
    child.on("close", (code, signal) => {
      if (signal) {
        return resolve({ error: `Timed out after ${TIMEOUT_SECONDS}s` });
      }
      try {
        const lastLine = stdout.trim().split("\n").pop() ?? "";
        resolve(resultSchema.parse(JSON.parse(lastLine)));
      } catch {
        const detail = stderr.trim().split("\n").pop() ?? "";
        resolve({ error: `Scoring failed (exit ${code ?? "?"}) ${detail}` });
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<z.infer<typeof resultSchema>>
) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST" });
  }
  const input = requestSchema.safeParse(req.body);
  if (!input.success) {
    const error = input.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    return res.status(400).json({ error });
  }

  const { model, tokens, images } = input.data;
  const result = await score({
    model: overrides[model] || tinkerModels[model] || model,
    tokens,
    images,
  });
  if (
    "logprobs" in result &&
    (result.logprobs.length !== tokens.length ||
      result.top.length !== tokens.length)
  ) {
    return res.status(502).json({ error: "Scores do not match the tokens" });
  }
  return res.status("error" in result ? 502 : 200).json(result);
}
