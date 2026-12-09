# /// script
# requires-python = ">=3.11"
# dependencies = ["tinker"]
# ///
"""Per-token log-probabilities of a prompt, scored through the Tinker API.

Run with `uv run scripts/logprobs.py`, which installs `tinker` on first use.

stdin:  {"model": str, "tokens": int[]}
stdout: {"logprobs": (float|null)[]}, one per token (the first is null),
        or {"error": str} with a non-zero exit code.
"""
import json
import os
import sys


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
        logprobs = list(client.compute_logprobs(prompt).result())
    except Exception as error:
        fail(f"Tinker API error: {error}")

    print(json.dumps({"logprobs": logprobs}))


main()
