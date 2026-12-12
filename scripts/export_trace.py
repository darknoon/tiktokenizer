# /// script
# requires-python = ">=3.11"
# dependencies = ["tml-renderers", "torch", "numpy"]
# ///
"""Render a canonical trace (OpenAI chat JSON) to Inkling 2 token text.

Images stay inline as data URIs in the template's own image slot:
`<|content_image|>data:image/png;base64,...<|end_message|>`, so the
playground can show the patch grid and score with the real image.

    uv run scripts/export_trace.py canonical.json out.txt [--messages N] [--effort 0.7]
"""

import argparse
import base64
import json
import math
import struct
import sys
from pathlib import Path

PATCH = 40  # Inkling 2: one position per 40x40 pixel patch


def image_size(data: bytes) -> tuple[int, int]:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", data[16:24])
    if data[:2] == b"\xff\xd8":  # JPEG: find the start-of-frame marker
        i = 2
        while i < len(data):
            marker, length = data[i + 1], struct.unpack(">H", data[i + 2 : i + 4])[0]
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                h, w = struct.unpack(">HH", data[i + 5 : i + 9])
                return w, h
            i += 2 + length
    raise ValueError("not a PNG or JPEG")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("canonical", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--messages", type=int, help="keep only the first N messages")
    p.add_argument("--effort", type=float, default=0.7, help="SFT uses medium = 0.7")
    args = p.parse_args()

    from tml_renderers import renderers
    from tml_renderers.chat import EncodedTextTokenSpan, ImageAssetPointerTokenSpan, MessageList

    canonical = json.loads(args.canonical.read_text())
    messages = canonical["messages"][: args.messages]
    r = renderers.Inkling2(effort=args.effort)
    ml = MessageList.from_openai_chat_dicts(messages, canonical.get("tools"))
    ex = r.render_for_sft(ml)[0]

    parts, positions, images = [], 0, 0
    for s in ex.input_token_spans:
        inner = s.span
        if isinstance(inner, EncodedTextTokenSpan):
            parts.append(r.tokenizer.decode(list(inner.int_tokens)))
            positions += len(inner.int_tokens)
        elif isinstance(inner, ImageAssetPointerTokenSpan):
            loc = inner.location
            if loc.startswith("data:"):
                uri = loc
                data = base64.b64decode(loc.split(",", 1)[1])
            else:
                data = Path(loc).read_bytes()
                fmt = "jpeg" if data[:2] == b"\xff\xd8" else "png"
                uri = f"data:image/{fmt};base64," + base64.b64encode(data).decode()
            w, h = image_size(data)
            expected = math.ceil(w / PATCH) * math.ceil(h / PATCH)
            if expected != inner.num_tokens:
                sys.exit(f"image {w}x{h}: renderer says {inner.num_tokens} positions, formula {expected}")
            parts.append(uri)
            positions += inner.num_tokens
            images += 1
        else:
            sys.exit(f"unsupported span {type(inner).__name__}")

    args.out.write_text("".join(parts))
    print(f"{len(messages)} messages, {images} images, {positions} positions -> {args.out}")


if __name__ == "__main__":
    main()
