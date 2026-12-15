---
title: "LLM Structured Output in TypeScript: Schemas, Validation, Retries"
description: "LLM structured output that holds up in production: design schemas for the model, validate with Zod, retry with feedback and handle refusals and truncation."
date: 2026-12-15
tags: [ai, llm, typescript]
---

Most LLM features I build don't end in a chat bubble. They end in a database row, a queue message or an API response that another piece of code consumes. That code doesn't care how eloquent the model was. It cares whether `priority` is one of three allowed values and whether `dueDate` is a real date.

Getting JSON out of a model is the easy part now. Getting *correct, typed data you can trust* is still an engineering problem, and it is mostly not solved by the provider flag you turn on. This post is how I approach LLM structured output in TypeScript: what native schema enforcement actually guarantees, how to design schemas the model can fill well, and the validation-and-retry layer I put around every call.

## What "structured output" actually guarantees

There are three levels, and people mix them up constantly:

1. **Prompt-only JSON.** You ask for JSON in the prompt and hope. Works surprisingly often, fails at the worst time.
2. **JSON mode.** The output is guaranteed to parse, but not to match your shape.
3. **Schema-constrained output.** The provider constrains decoding to your JSON Schema.

Level 3 is what OpenAI and Anthropic both call structured outputs, and it is a real improvement. But read the fine print. The [OpenAI Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs) says it constrains *completed, non-refusal* output to your schema, and states plainly that your application still needs to handle refusals, incomplete responses, API errors and business rules the schema does not express. The [Anthropic structured outputs docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) list the same two escape hatches: a refusal stop reason, where the refusal takes precedence over the schema, and hitting `max_tokens`, where the output may be incomplete and not match.

So even with the best provider support, you have four failure modes left:

| Failure | Caught by schema enforcement? | What catches it |
| --- | --- | --- |
| Model refuses | No | Check the refusal / stop reason before parsing |
| Output truncated by token limit | No | Check completion status, raise limit or shrink output |
| Valid shape, wrong values (bad date, impossible range) | Often no | Runtime validation with refinements |
| Valid shape, wrong meaning (hallucinated field) | No | Semantic checks against source data, evals |

That last row is the one that hurts. Structured output fixes syntax. It does not fix truth.

## Design the schema for the model, not for your database

The schema is a prompt. Every field name, enum value and description is read by the model and shapes what it generates. A few rules I follow:

- **Keep it flat and small.** Ask for the fields this step needs, not your whole domain entity. If you need a big object, split it into two calls with smaller schemas.
- **Use enums aggressively.** `"low" | "medium" | "high"` is far easier to get right than a free-text priority you normalise later.
- **Make "I don't know" representable.** If the input may not contain a due date, the schema must allow `null`. Otherwise you are forcing the model to invent one. OpenAI's strict mode requires every field to be listed as required, so optional data is modelled as nullable rather than omitted.
- **Put the reasoning field first, if you have one.** Models generate fields in order. A short `evidence` or `reasoning` string before the answer fields gives the model space to ground its answer, and gives you something to log.
- **Write descriptions.** `.describe()` in Zod ends up in the JSON Schema, and it is the cheapest prompt engineering you will ever do.

Also know what the provider's grammar does not enforce. Anthropic's docs, for example, list numeric and string-length constraints such as `minimum` or `maxLength` as unsupported in the schema itself, and note that their SDK helpers move such constraints into descriptions and validate afterwards. Whatever your provider, assume some constraints are advisory to the model and must be enforced by your own code.

## One schema, two jobs: Zod as the source of truth

In TypeScript I define the schema once in Zod and derive everything from it: the static type, the JSON Schema I send to the provider, and the runtime validator. Zod 4 ships [`z.toJSONSchema()`](https://zod.dev/json-schema), which outputs draft 2020-12 by default and sets `additionalProperties: false` on objects, which is what strict modes want.

Two caveats from the Zod docs matter here. Types that JSON Schema cannot represent, like `z.date()`, `z.transform()` or `z.custom()`, throw during conversion by default. And for transforms, conversion uses the *output* type unless you ask for `io: "input"`. In practice: keep the schema you send to the model plain (strings, numbers, enums, nullable fields), and do date parsing and cross-field rules in refinements that only run on your side.

Here is the wrapper I use. It is provider-agnostic: `callModel` is whatever SDK call you make, returning raw text plus a normalised stop status.

```ts
import { z } from "zod";

export const TaskExtraction = z.object({
  evidence: z
    .string()
    .describe("Quote the sentence(s) from the input that the task is based on."),
  title: z.string().describe("Short imperative task title, max ~80 chars."),
  priority: z.enum(["low", "medium", "high"]),
  dueDate: z
    .string()
    .nullable()
    .describe("ISO date YYYY-MM-DD if the input states one, otherwise null."),
});
export type TaskExtraction = z.infer<typeof TaskExtraction>;

// Rules the provider grammar won't enforce. Runs only on our side.
const TaskExtractionChecked = TaskExtraction.superRefine((task, ctx) => {
  if (task.dueDate !== null && Number.isNaN(Date.parse(task.dueDate))) {
    ctx.addIssue({ code: "custom", path: ["dueDate"], message: "not a valid ISO date" });
  }
  if (task.title.length > 120) {
    ctx.addIssue({ code: "custom", path: ["title"], message: "title too long" });
  }
});

export const taskJsonSchema = z.toJSONSchema(TaskExtraction);

type StopStatus = "complete" | "refusal" | "truncated";
type ModelCall = (messages: { role: "user" | "assistant"; content: string }[]) =>
  Promise<{ text: string; status: StopStatus }>;

export class StructuredOutputError extends Error {
  constructor(
    public readonly kind: "refusal" | "truncated" | "invalid",
    public readonly attempts: number,
    public readonly lastOutput: string,
    message: string,
  ) {
    super(message);
  }
}

export async function extractTask(
  input: string,
  callModel: ModelCall,
  maxAttempts = 3,
): Promise<TaskExtraction> {
  const messages: { role: "user" | "assistant"; content: string }[] = [
    { role: "user", content: `Extract one task from this message:\n\n${input}` },
  ];
  let lastOutput = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { text, status } = await callModel(messages);
    lastOutput = text;

    // Retrying a refusal or a truncation with the same budget rarely helps.
    if (status === "refusal") {
      throw new StructuredOutputError("refusal", attempt, text, "model refused");
    }
    if (status === "truncated") {
      throw new StructuredOutputError("truncated", attempt, text, "output hit token limit");
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }

    const result = TaskExtractionChecked.safeParse(json);
    if (result.success) return result.data;

    const problems =
      json === undefined
        ? "The response was not valid JSON."
        : result.error.issues
            .map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`)
            .join("\n");

    // Feed the exact validation errors back, then try again.
    messages.push(
      { role: "assistant", content: text },
      {
        role: "user",
        content: `Your answer failed validation:\n${problems}\nReturn corrected JSON only.`,
      },
    );
  }

  throw new StructuredOutputError(
    "invalid",
    maxAttempts,
    lastOutput,
    `no valid output after ${maxAttempts} attempts`,
  );
}
```

A few deliberate choices in there:

- **Refusals and truncation are not retried.** A refusal usually repeats; truncation needs a bigger token budget or a smaller schema, not another identical attempt. Both become a typed error the caller can branch on.
- **Retries carry the validation errors.** "Try again" is a coin toss. "`dueDate`: not a valid ISO date" is an instruction.
- **The retry budget is small.** If three attempts with explicit feedback don't fix it, the problem is the prompt, the schema or the input, and a fourth call just costs money.
- **The typed error keeps `lastOutput`.** You will want it in logs when you debug, and as a new case in your test set.

## Validate meaning, not just shape

Schema validation tells you the object is well-formed. For extraction tasks I add a cheap grounding check: does the `evidence` string actually appear in the input? If the model quotes something that isn't there, everything after it is suspect. A substring or normalised-whitespace match catches a surprising amount.

Other checks that are worth their few lines of code:

- [ ] IDs the model returns exist in the set you gave it (never trust a generated foreign key)
- [ ] Dates are in a plausible window, not just syntactically valid
- [ ] Numbers the model "extracted" appear somewhere in the source text
- [ ] Enum values are compared case-insensitively if your provider doesn't guarantee casing
- [ ] Low-confidence or null-heavy results go to a human, not straight to the database

This matters most when the input itself is noisy. In [Plantastic](/projects), the input to the AI step comes from a user's plant photo and OCR, so the text the model reasons about is already imperfect. In that kind of pipeline the interesting failures are not broken JSON but plausible-looking values built on a misread input, and only checks against the source data catch those.

## When NOT to do this (and the trade-offs)

Structured output is not free, and it is not always the right tool.

- **Don't force structure onto open-ended text.** If the product is a written explanation, ask for text. Wrapping prose in `{ "answer": "..." }` adds failure modes and buys nothing.
- **Don't build one giant schema.** Deeply nested schemas with dozens of fields are harder for the model and hit provider limits. Two focused calls usually beat one heroic one.
- **Mind the first-call latency.** OpenAI notes that the first request with a new schema has extra latency while it is processed; later requests with the same schema don't. Generating schemas dynamically per request throws that cache away.
- **Retries multiply cost and latency.** Every failed validation is another full model call. Track the retry rate as a metric; if it creeps up after a prompt or model change, that is your regression signal.
- **Portability has a price.** Provider-native strict modes each have their own supported subset of JSON Schema. Keeping Zod as the source of truth and validating yourself means you can switch providers, or fall back to prompt-only JSON on a model without strict support, without rewriting business logic.

## FAQ

### Is JSON mode enough if I validate with Zod afterwards?

It can work, but you will spend more on retries. JSON mode guarantees parseable JSON, not your shape, so you are relying on the validation loop to fix structural mistakes that schema-constrained decoding would have prevented. Use native structured outputs where available and keep Zod as the safety net.

### Should I use tool calling or a response format for structured output?

If the model is choosing *whether* to call something, use tools. If you always want a typed answer, use the response-format / JSON-schema output. Anthropic, for example, supports `strict: true` on tool definitions too, and its docs note that one response can contain either a tool call or JSON text, so check the stop reason and content blocks. The validation layer above works the same either way.

## Key takeaways

- Schema-constrained output fixes syntax, not truth. Refusals, truncation, invalid values and hallucinated content are still your problem.
- Treat the schema as a prompt: flat, enum-heavy, nullable where data may be missing, with descriptions and an evidence field first.
- Define the schema once in Zod; derive the type, the JSON Schema and the runtime validator from it.
- Retry only validation failures, with the exact errors fed back, and cap attempts at two or three.
- Add semantic checks against the source data, and turn every failure you log into a test case.

If you are wiring LLMs into a TypeScript or Python backend and want a second pair of eyes on the design, my [skills](/skills) page shows what I work with, and you can reach me via [contact](/contact).
