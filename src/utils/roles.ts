import type { Segment } from "./segments";
import { BLOCKS } from "./editorText";

export type Role = "system" | "user" | "model" | "tool";

// Inkling names the role in the start token itself
const INKLING: Record<string, Role> = {
  "<|message_system|>": "system",
  "<|message_user|>": "user",
  "<|message_model|>": "model",
  "<|message_tool|>": "tool",
};

// ChatML and Llama 3 name it in the text right after the start token
const NAMED: Record<string, Role> = {
  system: "system",
  developer: "system",
  user: "user",
  assistant: "model",
  tool: "tool",
  ipython: "tool",
};

/** Background class per role. Literal so Tailwind sees them. */
export const ROLE_CLASS: Record<Role, string> = {
  system: "bg-violet-200",
  user: "bg-sky-200",
  tool: "bg-amber-200",
  model: "bg-green-200",
};

/**
 * SFT loss weight: only the model's own tokens are trained on, from its start
 * token through the end-of-sampling token.
 */
export const lossWeight = (role: Role | null) => (role === "model" ? 1 : 0);

/**
 * The role of the message each segment belongs to, or null outside messages.
 * A message runs from its start token through its end token, plus the
 * block's suffix token when one follows (Inkling's end of sampling).
 */
export function segmentRoles(segments: Segment[]): (Role | null)[] {
  const roles: (Role | null)[] = new Array(segments.length).fill(null);
  let open: { first: number; end: string; role: Role | null } | undefined;
  let closed: { role: Role | null; suffix?: string } | undefined;

  segments.forEach(({ text }, i) => {
    if (closed?.suffix === text) {
      roles[i] = closed.role;
      closed = undefined;
      return;
    }
    closed = undefined;

    const block = BLOCKS.find((b) => b.starts.includes(text));
    if (block) {
      open = { first: i, end: block.end, role: INKLING[text] ?? null };
    } else if (open && open.role == null && text.trim()) {
      // The first text after a ChatML or Llama 3 start token names the role
      const name = /^\s*(\w+)/.exec(text)?.[1]?.toLowerCase() ?? "";
      open.role = NAMED[name] ?? "user";
      roles.fill(open.role, open.first, i);
    }
    if (!open) return;

    roles[i] = open.role;
    if (text === open.end) {
      closed = {
        role: open.role,
        suffix: BLOCKS.find((b) => b.end === text)?.suffix,
      };
      open = undefined;
    }
  });
  return roles;
}
