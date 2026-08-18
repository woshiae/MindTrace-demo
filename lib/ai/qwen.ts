import type { ZodType } from "zod";

const QWEN_ENDPOINT = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
const QWEN_MODEL = "qwen3.7-plus";

function parseJsonContent(content: string) {
  const trimmed = content.trim().replace(/^```json\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(trimmed) as unknown;
}

class QwenHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "QwenHttpError";
  }
}

function describeOutputError(error: unknown) {
  if (error instanceof SyntaxError) return `JSON 解析失败：${error.message}`;
  if (error instanceof Error) return error.message.slice(0, 500);
  return "未知的结构化输出错误";
}

export async function callQwenJson<T>(args: {
  apiKey: string;
  systemPrompt: string;
  userPrompt: string;
  schema: ZodType<T>;
  maxCompletionTokens?: number;
  operation?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}) {
  let lastError: unknown;
  let previousFailure = "";
  const baseTokenBudget = args.maxCompletionTokens ?? 1800;
  const fetchImpl = args.fetchImpl ?? fetch;
  const operation = args.operation ?? "structured_output";

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenBudget = attempt === 0
      ? baseTokenBudget
      : Math.min(Math.max(baseTokenBudget * 2, baseTokenBudget + 1200), 10_000);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), args.timeoutMs ?? 120_000);

    try {
      const response = await fetchImpl(QWEN_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${args.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: QWEN_MODEL,
          messages: [
            { role: "system", content: args.systemPrompt },
            {
              role: "user",
              content: attempt === 0
                ? args.userPrompt
                : `${args.userPrompt}\n\n上一次输出未通过：${previousFailure}\n请重新生成一个更紧凑、完整的 JSON 对象。严格遵守列表数量上限，省略弱证据，所有字符串保持简短；不要输出 Markdown 或解释。`,
            },
          ],
          response_format: { type: "json_object" },
          enable_thinking: false,
          temperature: 0.2,
          max_completion_tokens: tokenBudget,
        }),
      });

      if (!response.ok) {
        const detail = await response.text();
        throw new QwenHttpError(`Qwen API ${response.status}: ${detail.slice(0, 400)}`, response.status);
      }

      const data = (await response.json()) as {
        choices?: Array<{
          finish_reason?: string | null;
          message?: { content?: string };
        }>;
        usage?: {
          completion_tokens?: number;
          prompt_tokens?: number;
        };
      };
      const choice = data.choices?.[0];
      const content = choice?.message?.content;
      if (!content) throw new Error("Qwen response did not contain JSON content");
      if (choice.finish_reason === "length") {
        throw new Error(`模型输出达到 ${tokenBudget} Token 上限，JSON 被截断`);
      }
      return args.schema.parse(parseJsonContent(content));
    } catch (error) {
      lastError = error;
      previousFailure = describeOutputError(error);
      console.warn("MindTrace Qwen structured output retry", {
        operation,
        attempt: attempt + 1,
        tokenBudget,
        error: previousFailure,
      });

      const nonRetryableHttpError = error instanceof QwenHttpError
        && error.status >= 400
        && error.status < 500
        && error.status !== 408
        && error.status !== 429;
      if (nonRetryableHttpError) break;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Qwen structured output failed");
}
