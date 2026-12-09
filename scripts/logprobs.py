# /// script
# requires-python = ">=3.11"
# dependencies = ["tinker"]
# ///
"""Per-token log-probabilities of a prompt, scored through the Tinker API,
with the model's most likely tokens at each position.

Run with `uv run scripts/logprobs.py`, which installs `tinker` on first use.

stdin:  {"model": str, "tokens": int[]}
stdout: {"logprobs": (float|null)[], "top": ([id, logprob][]|null)[]}, one
        entry per token (the first is null): the token's own logprob, and the
        TOP_K likeliest tokens at its position.
        Or {"error": str} with a non-zero exit code.
"""
import json
import os
import sys

TOP_K = 5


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
        prompt = types.ModelInput.from_ints(request["tokens"])
        # One pass over the prompt; the single generated token is ignored
        response = client.sample(
            prompt=prompt,
            num_samples=1,
            sampling_params=types.SamplingParams(max_tokens=1),
            include_prompt_logprobs=True,
            topk_prompt_logprobs=TOP_K,
        ).result()
        logprobs = list(response.prompt_logprobs)
        top = [
            None if row is None else [[int(id), float(lp)] for id, lp in row]
            for row in response.topk_prompt_logprobs
        ]
    except Exception as error:
        fail(f"Tinker API error: {error}")

    print(json.dumps({"logprobs": logprobs, "top": top}))


main()
