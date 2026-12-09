import type { AllOptions } from "~/models";

/** The chat format a model's special tokens belong to. */
export type Format = "chatml" | "llama3" | "inkling";

export function formatOf(model: AllOptions): Format {
  if (model === "thinkingmachines/Inkling-2-Mini") return "inkling";
  if (model.startsWith("meta-llama/Meta-Llama-3")) return "llama3";
  return "chatml";
}

type Example = {
  name: string;
  /** One text for every model, or one per chat format that has it */
  text: string | Partial<Record<Format, string>>;
};

// The Inkling texts are its chat template's own output for each conversation
// (rendered with Python, then pasted here), so the tokens are exactly what the
// model is sent: the "Thinking effort" system message, a thinking part before
// each reply, tool declarations and tool calls. The conversations themselves
// are written by hand, not recorded from the model.
export const EXAMPLES: Example[] = [
  {
    name: "Chat",
    text: {
      chatml:
        "<|im_start|>system<|im_sep|>You are a helpful assistant<|im_end|>" +
        "<|im_start|>user<|im_sep|>I like to eat pizza on Sundays<|im_end|>" +
        "<|im_start|>assistant<|im_sep|>",
      llama3:
        "<|start_header_id|>system<|end_header_id|>\n" +
        "\n" +
        "You are a helpful assistant<|eot_id|>" +
        "<|start_header_id|>user<|end_header_id|>\n" +
        "\n" +
        "I like to eat pizza on Sundays<|eot_id|>" +
        "<|start_header_id|>assistant<|end_header_id|>\n" +
        "\n",
      inkling:
        "<|message_system|><|content_text|>You are a helpful assistant<|end_message|>" +
        "<|message_system|><|content_text|>Thinking effort level: 0.9<|end_message|>" +
        "<|message_user|><|content_text|>I like to eat pizza on Sundays<|end_message|>" +
        "<|message_model|><|content_thinking|>The user shared a simple personal preference. A short, friendly reply with a follow-up question fits.<|end_message|>" +
        "<|message_model|><|content_text|>Sunday pizza sounds like a great tradition. What do you usually order?<|end_message|>" +
        "<|content_model_end_sampling|>",
    },
  },
  {
    name: "Thinking",
    text: {
      inkling:
        "<|message_system|><|content_text|>Thinking effort level: 0.9<|end_message|>" +
        "<|message_user|><|content_text|>A bat and a ball cost $1.10 together. The bat costs $1.00 more than the ball. How much does the ball cost?<|end_message|>" +
        "<|message_model|><|content_thinking|>The tempting answer is 10 cents, but then the bat would be $1.10 and the total $1.20.\n" +
        "\n" +
        "Let the ball cost x. The bat costs x + 1.00, so x + (x + 1.00) = 1.10.\n" +
        "2x = 0.10, so x = 0.05.\n" +
        "\n" +
        "Check: ball $0.05, bat $1.05, total $1.10, difference $1.00. Correct.<|end_message|>" +
        "<|message_model|><|content_text|>The ball costs 5 cents. The bat costs $1.05, which is exactly $1.00 more, and together they come to $1.10.<|end_message|>" +
        "<|content_model_end_sampling|>",
    },
  },
  {
    name: "Agent trace",
    text: {
      inkling:
        '<|message_system|>tool_declare<|content_xml|>[{"description":"Run a shell command in the repository and return its output.","name":"run_command","parameters":{"properties":{"command":{"description":"The command to run","type":"string"}},"required":["command"],"type":"object"},"type":"function"},{"description":"Read a file from the repository.","name":"read_file","parameters":{"properties":{"path":{"description":"Path relative to the repository root","type":"string"}},"required":["path"],"type":"object"},"type":"function"},{"description":"Replace one exact piece of text in a file.","name":"edit_file","parameters":{"properties":{"new":{"description":"The text to put in its place","type":"string"},"old":{"description":"The text to replace","type":"string"},"path":{"description":"Path relative to the repository root","type":"string"}},"required":["path","old","new"],"type":"object"},"type":"function"}]<|end_message|>' +
        "<|message_system|><|content_text|>You are a coding agent working in a git repository. Use the tools to inspect and change files, and run the tests before you say you are done.<|end_message|>" +
        "<|message_system|><|content_text|>Thinking effort level: 0.9<|end_message|>" +
        "<|message_user|><|content_text|>The test for parse_duration is failing. Can you fix it?<|end_message|>" +
        "<|message_model|><|content_thinking|>I should see the failure before reading any code.<|end_message|>" +
        '<|message_model|>run_command<|content_invoke_tool_json|>{"name":"run_command","args":{"command":"pytest tests/test_duration.py -q"}}<|end_message|>' +
        "<|content_model_end_sampling|><|message_tool|>run_command<|content_text|>.F                                                                       [100%]\n" +
        "=================================== FAILURES ===================================\n" +
        "___________________________ test_minutes_and_seconds ___________________________\n" +
        "\n" +
        "    def test_minutes_and_seconds():\n" +
        '>       assert parse_duration("1m30s") == 90\n' +
        "E       AssertionError: assert 30 == 90\n" +
        "\n" +
        "tests/test_duration.py:9: AssertionError\n" +
        "1 failed, 1 passed in 0.04s<|end_message|>" +
        '<|message_model|><|content_thinking|>Single units pass, but "1m30s" gives 30, so only the last part is counted. Look at the parser.<|end_message|>' +
        '<|message_model|>read_file<|content_invoke_tool_json|>{"name":"read_file","args":{"path":"duration.py"}}<|end_message|>' +
        "<|content_model_end_sampling|><|message_tool|>read_file<|content_text|>import re\n" +
        "\n" +
        'UNITS = {"h": 3600, "m": 60, "s": 1}\n' +
        "\n" +
        "\n" +
        "def parse_duration(text: str) -> int:\n" +
        '    """Seconds in a duration such as "1h", "45s" or "1m30s"."""\n' +
        "    total = 0\n" +
        '    for value, unit in re.findall(r"(\\d+)([hms])", text):\n' +
        "        total = int(value) * UNITS[unit]\n" +
        "    return total\n" +
        "<|end_message|>" +
        "<|message_model|><|content_thinking|>The loop assigns to total instead of adding to it, so each unit overwrites the one before. It should be +=.<|end_message|>" +
        '<|message_model|>edit_file<|content_invoke_tool_json|>{"name":"edit_file","args":{"new":"total += int(value) * UNITS[unit]","old":"total = int(value) * UNITS[unit]","path":"duration.py"}}<|end_message|>' +
        "<|content_model_end_sampling|><|message_tool|>edit_file<|content_text|>Edited duration.py (1 replacement)<|end_message|>" +
        "<|message_model|><|content_thinking|>Run the tests again to confirm the fix.<|end_message|>" +
        '<|message_model|>run_command<|content_invoke_tool_json|>{"name":"run_command","args":{"command":"pytest tests/test_duration.py -q"}}<|end_message|>' +
        "<|content_model_end_sampling|><|message_tool|>run_command<|content_text|>..                                                                       [100%]\n" +
        "2 passed in 0.03s<|end_message|>" +
        '<|message_model|><|content_text|>Fixed. `parse_duration` overwrote its running total on every unit, so "1m30s" came out as 30 instead of 90. It now adds each part (`+=` in duration.py), and both tests in tests/test_duration.py pass.<|end_message|>' +
        "<|content_model_end_sampling|>",
    },
  },
  {
    name: "Plain text",
    text:
      'A tokenizer splits text into the pieces a language model reads. Common words are usually one token, while rare words, names and numbers break into several: "tokenization" may be two pieces, and 3.14159 can be four or five.\n' +
      "\n" +
      'Spaces matter too. Most tokenizers attach the space to the word that follows it, so "hello" and " hello" are different tokens. Emoji such as 🍕 and text in other scripts (こんにちは, مرحبا) often cost more tokens than their length suggests.',
  },
  {
    name: "Code",
    text:
      "def fibonacci(n: int) -> list[int]:\n" +
      '    """Return the first n Fibonacci numbers."""\n' +
      "    numbers = [0, 1]\n" +
      "    while len(numbers) < n:\n" +
      "        numbers.append(numbers[-1] + numbers[-2])\n" +
      "    return numbers[:n]\n" +
      "\n" +
      "\n" +
      'if __name__ == "__main__":\n' +
      "    print(fibonacci(10))  # [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]\n",
  },
];

export function exampleText(name: string, format: Format): string | undefined {
  const text = EXAMPLES.find((e) => e.name === name)?.text;
  return typeof text === "string" ? text : text?.[format];
}

/** The examples a model in this format can load. */
export const examplesFor = (format: Format) =>
  EXAMPLES.filter((e) => exampleText(e.name, format) != null);
