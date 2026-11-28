import 'server-only';

/**
 * Chat completions over OpenRouter or any OpenAI-compatible endpoint (Ollama, LM Studio, vLLM, a
 * hosted gateway). Calls stay small and focused: one paper, one small batch, one question. Without a
 * model every AI step falls back to the rule-based path; nothing is invented to fill the gap.
 */
export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };
export type CompleteInput = {
  task?: 'fast' | 'review';
  messages: ChatMessage[];
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
};
export type Complete = (input: CompleteInput) => Promise<string>;

export class LlmError extends Error {
  constructor(
    readonly code: 'not_configured' | 'refusal' | 'quota' | 'busy' | 'upstream' | 'timeout',
    message: string,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

const env = (name: string) => process.env[name]?.trim() ?? '';
const baseUrl = () => (env('LLM_BASE_URL') || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
const apiKey = () => env('LLM_API_KEY') || env('OPENROUTER_API_KEY');
const isOpenRouter = () => baseUrl().includes('openrouter.ai');

/** A local endpoint (LLM_BASE_URL) needs no key; OpenRouter does. */
export const llmAvailable = () => Boolean(apiKey() || env('LLM_BASE_URL'));

const model = (task: 'fast' | 'review') =>
  (task === 'fast' ? env('LLM_FAST_MODEL') : '') || env('LLM_MODEL');

/** Hard ceiling on one response, including any retry after a truncated answer. */
const MAX_OUTPUT_TOKENS = 16000;
/** Reasoning models spend output budget on hidden thinking, so each task gets room on top. */
const REASONING = {
  fast: { effort: 'medium', headroom: 4000 },
  review: { effort: 'high', headroom: 8000 },
} as const;

export function createComplete(): Complete {
  return async (input) => {
    if (!llmAvailable()) throw new LlmError('not_configured', 'Set LLM_API_KEY or LLM_BASE_URL to enable AI analysis.');
    const task = input.task ?? 'fast';
    const configured = model(task);
    const reasoning = REASONING[task];
    const signal = AbortSignal.any([AbortSignal.timeout(180_000), ...(input.signal ? [input.signal] : [])]);
    let maxTokens = Math.min(MAX_OUTPUT_TOKENS, (input.maxTokens ?? 4000) + reasoning.headroom);
    let busyRetries = 0;
    let lengthRetried = false;
    for (;;) {
      let response: Response;
      try {
        response = await fetch(`${baseUrl()}/chat/completions`, {
          method: 'POST',
          signal,
          headers: {
            ...(apiKey() ? { Authorization: `Bearer ${apiKey()}` } : {}),
            'Content-Type': 'application/json',
            ...(isOpenRouter() ? { 'X-OpenRouter-Title': 'Research Gap Finder OSS' } : {}),
          },
          body: JSON.stringify({
            ...(configured ? { model: configured } : {}),
            messages: input.messages,
            max_tokens: maxTokens,
            temperature: input.temperature ?? 0.2,
            ...(input.json ? { response_format: { type: 'json_object' } } : {}),
            ...(isOpenRouter()
              ? { reasoning: { effort: reasoning.effort, exclude: true }, provider: { data_collection: 'deny' } }
              : {}),
          }),
        });
      } catch (error) {
        if (input.signal?.aborted) throw error;
        throw new LlmError(
          signal.aborted ? 'timeout' : 'upstream',
          signal.aborted ? 'The model timed out.' : 'The model endpoint could not be reached.',
        );
      }
      if ((response.status === 429 || response.status >= 500) && busyRetries < 2) {
        busyRetries++;
        await new Promise((resolve) => setTimeout(resolve, 750 * busyRetries));
        continue;
      }
      if (response.status === 401 || response.status === 403)
        throw new LlmError('not_configured', 'The model endpoint rejected the API key.');
      if (response.status === 402) throw new LlmError('quota', 'The model account needs credits.');
      if (!response.ok)
        throw new LlmError('upstream', `The model endpoint returned ${response.status}. Check the model id and JSON-output support.`);
      const result = (await response.json()) as {
        choices?: { message?: { content?: string; refusal?: string }; finish_reason?: string }[];
        error?: unknown;
      };
      if (result.error) throw new LlmError('upstream', 'The model could not complete this request.');
      const choice = result.choices?.[0];
      if (choice?.message?.refusal || choice?.finish_reason === 'content_filter')
        throw new LlmError('refusal', 'The model declined this request.');
      if (choice?.finish_reason === 'length') {
        // One retry with a larger output budget for the same focused prompt; never a bigger prompt.
        if (!lengthRetried && maxTokens < MAX_OUTPUT_TOKENS) {
          lengthRetried = true;
          maxTokens = Math.min(MAX_OUTPUT_TOKENS, maxTokens * 2);
          continue;
        }
        throw new LlmError('upstream', `The model hit its ${maxTokens}-token output limit before finishing.`);
      }
      const text = choice?.message?.content?.trim();
      if (!text) throw new LlmError('upstream', 'The model returned an empty response.');
      return text;
    }
  };
}
