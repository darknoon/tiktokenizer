import { env } from "~/env.mjs";
import { openSourceModels, tempLlama3HackGetRevision } from "~/models";
import { promises as fs } from "fs";
import { resolve } from "path";
import { z } from "zod";

/**
 * Newer tokenizer.json files store BPE merges as ["a", "b"] pairs;
 * transformers.js 2.17 only reads the older "a b" strings.
 */
function compatible(file: string, text: string): string {
  if (file !== "tokenizer.json") return text;
  const json = JSON.parse(text) as { model?: { merges?: unknown[] } };
  const merges = json.model?.merges;
  if (!json.model || !merges?.some(Array.isArray)) return text;
  json.model.merges = merges.map((m) => (Array.isArray(m) ? m.join(" ") : m));
  return JSON.stringify(json);
}

async function download() {
  for (const modelName of Object.values(openSourceModels.Values)) {
    const [orgId, modelId] = z
      .tuple([z.string(), z.string()])
      .parse(modelName.split("/"));

    const rev = tempLlama3HackGetRevision(modelName);

    for (const file of ["tokenizer.json", "tokenizer_config.json"]) {
      const targetDir = resolve("public/hf", orgId, modelId);
      const targetPath = resolve(targetDir, file);

      if (await fs.stat(targetPath).catch(() => null)) {
        console.log("Skipping", targetPath);
        continue;
      }

      // eg https://huggingface.co/codellama/CodeLlama-7b-hf/resolve/main/tokenizer.json
      const url = `https://huggingface.co/${orgId}/${modelId}/resolve/${encodeURIComponent(
        rev
      )}/${file}`;
      let res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${env.HF_API_KEY}`,
          ContentType: "application/json",
        },
      });
      // A stale key is rejected even for public repos, which need no key
      if (res.status === 401) res = await fetch(url);

      if (!res.ok) {
        throw new Error(`Failed to fetch ${file} for ${modelName}`);
      }

      await fs.mkdir(targetDir, { recursive: true });
      console.log("Writing to", targetPath);
      await fs.writeFile(targetPath, compatible(file, await res.text()));
    }
  }
}

download();
