# /// script
# requires-python = ">=3.11"
# dependencies = ["tinker"]
# ///
"""Per-token log-probabilities of a prompt, scored through the Tinker API,
with the model's most likely tokens at each position.

Run with `uv run scripts/logprobs.py`, which installs `tinker` on first use.

stdin:  {"model": str, "tokens": int[],
         "images": [{"format": "png"|"jpeg", "data": base64, "positions": int}]}
        An image's positions are a run of -1 in `tokens`, images in order.
stdout: {"logprobs": (float|null)[], "top": ([id, logprob][]|null)[]}, one
        entry per token (the first is null): the token's own logprob, and the
        TOP_K likeliest tokens at its position.
        Image positions have no score: null in both.
        Or {"error": str} with a non-zero exit code.
"""
import json
import os
import sys

TOP_K = 5
IMAGE = -1


def model_input(types, tokens, images):
    """Text runs as token chunks, each run of IMAGE positions as one image."""
    chunks, run, images = [], [], list(images)
    i = 0
    while i < len(tokens):
        if tokens[i] != IMAGE:
            run.append(tokens[i])
            i += 1
            continue
        if run:
            chunks.append(types.EncodedTextChunk(tokens=run))
            run = []
        if not images:
            fail("more image positions than images")
        image = images.pop(0)
        n = image["positions"]
        if tokens[i : i + n] != [IMAGE] * n:
            fail("image positions do not match the image sizes")
        chunks.append(
            types.ImageChunk(
                data=image["data"], format=image["format"], expected_tokens=n
            )
        )
        i += n
    if run:
        chunks.append(types.EncodedTextChunk(tokens=run))
    if images:
        fail("more images than image positions")
    return types.ModelInput(chunks=chunks)


def fail(message):
    print(json.dumps({"error": message}))
    sys.exit(1)


def main():
    request = json.load(sys.stdin)
    if not os.environ.get("TINKER_API_KEY"):
        fail("TINKER_API_KEY is not set")

    try:
        import tinker
        from tinker import types

        client = tinker.ServiceClient().create_sampling_client(
            base_model=request["model"]
        )
        if hasattr(client, "result"):  # the docs show both forms
            client = client.result()
        tokens = request["tokens"]
        prompt = model_input(types, tokens, request.get("images", []))
        # One pass over the prompt; the single generated token is ignored
        response = client.sample(
            prompt=prompt,
            num_samples=1,
            sampling_params=types.SamplingParams(max_tokens=1),
            include_prompt_logprobs=True,
            topk_prompt_logprobs=TOP_K,
        ).result()
        # Tinker returns -9999 at image positions: they are not predicted
        logprobs = [
            None if t == IMAGE else lp
            for t, lp in zip(tokens, response.prompt_logprobs)
        ]
        top = [
            None
            if row is None or t == IMAGE
            else [[int(id), float(lp)] for id, lp in row]
            for t, row in zip(tokens, response.topk_prompt_logprobs)
        ]
    except Exception as error:
        fail(f"Tinker API error: {error}")

    print(json.dumps({"logprobs": logprobs, "top": top}))


main()
