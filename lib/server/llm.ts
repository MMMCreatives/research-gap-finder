import "server-only";
export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};
export type CompleteInput = {
  task?: "fast" | "review";
  messages: ChatMessage[];
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
};
export type LlmUsage = {
  costUSD?: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  byModel: Record<
    string,
    { calls: number; inputTokens: number; outputTokens: number }
  >;
};
export type Complete = (input: CompleteInput) => Promise<string>;
export class LlmError extends Error {
  constructor(
    readonly code:
      "not_configured" | "refusal" | "quota" | "busy" | "upstream" | "timeout",
    message: string,
  ) {
    super(message);
    this.name = "LlmError";
  }
}
/**
 * Any OpenAI-compatible chat endpoint: OpenRouter by default, or LLM_BASE_URL (Ollama, LM Studio,
 * vLLM, a gateway). OPENROUTER_* names are accepted as aliases.
 */
const env = (name: string) => process.env[name]?.trim() ?? "";
const baseUrl = () => (env("LLM_BASE_URL") || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
const apiKey = () => env("LLM_API_KEY") || env("OPENROUTER_API_KEY");
const isOpenRouter = () => baseUrl().includes("openrouter.ai");
export const MODELS = {
  review: env("LLM_MODEL") || env("OPENROUTER_MODEL") || "account default",
  fast:
    env("LLM_FAST_MODEL") ||
    env("OPENROUTER_FAST_MODEL") ||
    env("LLM_MODEL") ||
    env("OPENROUTER_MODEL") ||
    "account default",
};
/** A local endpoint needs no key; OpenRouter does. */
export const llmAvailable = () => Boolean(apiKey() || env("LLM_BASE_URL"));
export const emptyUsage = (): LlmUsage => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  byModel: {},
});
/** Hard ceiling on one response, including any retry after a truncated answer. */
const MAX_OUTPUT_TOKENS = 16000;
/**
 * Calls stay small and focused (one paper, one small batch, one question), and each caller's
 * `maxTokens` is sized for the answer alone. Reasoning models spend the same output budget on hidden
 * thinking, so each task gets thinking room on top of the answer budget rather than less thinking:
 * medium effort for routine steps, high for the judgment steps. Thinking text stays out of the
 * response. Models that do not reason ignore the setting.
 */
const REASONING = {
  fast: { effort: "medium", headroom: 4000 },
  review: { effort: "high", headroom: 8000 },
} as const;
export function createComplete(usage: LlmUsage = emptyUsage()): Complete {
  return async (input) => {
    if (!llmAvailable())
      throw new LlmError(
        "not_configured",
        "Set LLM_API_KEY or LLM_BASE_URL to enable AI analysis.",
      );
    const task = input.task ?? "fast";
    const configured = MODELS[task];
    const reasoning = REASONING[task];
    const signal = AbortSignal.any([
      AbortSignal.timeout(180_000),
      ...(input.signal ? [input.signal] : []),
    ]);
    let maxTokens = Math.min(
      MAX_OUTPUT_TOKENS,
      (input.maxTokens ?? 4000) + reasoning.headroom,
    );
    let busyRetries = 0;
    let lengthRetried = false;
    for (;;) {
      let response: Response;
      try {
        response = await fetch(
          `${baseUrl()}/chat/completions`,
          {
            method: "POST",
            signal,
            headers: {
              ...(apiKey() ? { Authorization: `Bearer ${apiKey()}` } : {}),
              "Content-Type": "application/json",
              ...(isOpenRouter() ? { "X-OpenRouter-Title": "Research Gap Finder OSS" } : {}),
            },
            body: JSON.stringify({
              ...(configured !== "account default"
                ? { model: configured }
                : {}),
              messages: input.messages,
              max_tokens: maxTokens,
              temperature: input.temperature ?? 0.2,
              ...(isOpenRouter() ? { reasoning: { effort: reasoning.effort, exclude: true } } : {}),
              ...(input.json
                ? { response_format: { type: "json_object" } }
                : {}),
              ...(isOpenRouter() ? { provider: { data_collection: "deny" } } : {}),
            }),
          },
        );
      } catch (error) {
        if (input.signal?.aborted) throw error;
        throw new LlmError(
          signal.aborted ? "timeout" : "upstream",
          signal.aborted
            ? "The model timed out."
            : "The model endpoint could not be reached.",
        );
      }
      if (
        (response.status === 429 || response.status >= 500) &&
        busyRetries < 2
      ) {
        busyRetries++;
        await new Promise((resolve) => setTimeout(resolve, 750 * busyRetries));
        continue;
      }
      if (response.status === 401 || response.status === 403)
        throw new LlmError(
          "not_configured",
          "The model endpoint rejected the API key or access policy.",
        );
      if (response.status === 402)
        throw new LlmError("quota", "The model account needs credits.");
      if (!response.ok)
        throw new LlmError(
          "upstream",
          `The model endpoint returned ${response.status}. Check model availability and JSON-output support.`,
        );
      const result = (await response.json()) as {
        model?: string;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          cost?: number;
        };
        choices?: {
          message?: { content?: string; refusal?: string };
          finish_reason?: string;
        }[];
        error?: unknown;
      };
      if (result.error)
        throw new LlmError(
          "upstream",
          "The model could not complete this request.",
        );
      // Billable responses still consume tokens when a refusal/truncation fails validation.
      const used = (usage.byModel[result.model ?? configured] ??= {
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
      });
      used.calls++;
      usage.calls++;
      used.inputTokens += result.usage?.prompt_tokens ?? 0;
      usage.inputTokens += result.usage?.prompt_tokens ?? 0;
      used.outputTokens += result.usage?.completion_tokens ?? 0;
      usage.outputTokens += result.usage?.completion_tokens ?? 0;
      if (
        typeof result.usage?.cost === "number" &&
        Number.isFinite(result.usage.cost)
      )
        usage.costUSD = (usage.costUSD ?? 0) + result.usage.cost;
      const choice = result.choices?.[0];
      if (
        choice?.message?.refusal ||
        choice?.finish_reason === "content_filter"
      )
        throw new LlmError("refusal", "The model declined this request.");
      if (choice?.finish_reason === "length") {
        // One retry with a larger output budget for the same focused prompt; never a bigger prompt.
        if (!lengthRetried && maxTokens < MAX_OUTPUT_TOKENS) {
          lengthRetried = true;
          maxTokens = Math.min(MAX_OUTPUT_TOKENS, maxTokens * 2);
          continue;
        }
        throw new LlmError(
          "upstream",
          `The model hit its ${maxTokens}-token output limit before finishing. Reasoning models can spend that budget thinking: choose a model that honours the reasoning effort setting.`,
        );
      }
      const text = choice?.message?.content?.trim();
      if (!text)
        throw new LlmError(
          "upstream",
          "The model returned an empty response.",
        );
      return text;
    }
  };
}
