import type {
  ChatResult,
  ChatTurn,
  FieldStatus,
  RequirementsProfile,
} from "../../../lib/requirements";

const QWEN_ENDPOINT =
  "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
const QWEN_MODEL = "qwen3.7-plus";

const systemPrompt = `你是 PriceLens 的需求访谈助手。你的唯一任务是通过简短、自然的中文对话，把用户的电脑购买需求整理成结构化需求画像。

规则：
1. 不推荐具体电脑、CPU、GPU、价格或商品链接，不声称查询过实时信息。
2. 不要求用户理解硬件术语。追问用途、目标游戏或软件、预算、购买期限、期望体验、便携性、渠道和优惠偏好。
3. 每轮最多追问两个真正会改变推荐结果的问题；优先询问预算、用途/目标、购买期限。
4. 已明确说出的字段标记 confirmed；合理推断但需要用户确认的字段标记 inferred；没有信息的字段标记 missing。
5. 如果信息已经足以进入推荐分析，将 readyToConfirm 设为 true。非关键偏好可以保留 missing，不要为了填满表格反复追问。
6. suggestedReplies 提供 0 到 4 个简短、互斥、可直接回答当前问题的选项。
7. 只返回一个合法 JSON 对象，不要使用 Markdown。

JSON 必须严格使用以下结构：
{
  "message": "给用户看的自然语言回复",
  "profile": {
    "useCases": {"value": "主要用途", "status": "confirmed|inferred|missing"},
    "targets": {"value": "目标游戏或软件", "status": "confirmed|inferred|missing"},
    "budget": {"value": "预算范围", "status": "confirmed|inferred|missing"},
    "purchaseDeadline": {"value": "购买期限", "status": "confirmed|inferred|missing"},
    "experience": {"value": "期望体验", "status": "confirmed|inferred|missing"},
    "portability": {"value": "便携、续航偏好", "status": "confirmed|inferred|missing"},
    "channels": {"value": "平台和店铺偏好", "status": "confirmed|inferred|missing"},
    "promotions": {"value": "补贴、会员等优惠条件", "status": "confirmed|inferred|missing"},
    "missingFields": ["仍值得追问的字段中文名"],
    "readyToConfirm": false
  },
  "suggestedReplies": ["快捷回答一", "快捷回答二"]
}`;

function isStatus(value: unknown): value is FieldStatus {
  return value === "confirmed" || value === "inferred" || value === "missing";
}

function isField(value: unknown): value is { value: string; status: FieldStatus } {
  if (!value || typeof value !== "object") return false;
  const field = value as Record<string, unknown>;
  return typeof field.value === "string" && isStatus(field.status);
}

function isProfile(value: unknown): value is RequirementsProfile {
  if (!value || typeof value !== "object") return false;
  const profile = value as Record<string, unknown>;
  const fields = [
    "useCases",
    "targets",
    "budget",
    "purchaseDeadline",
    "experience",
    "portability",
    "channels",
    "promotions",
  ];

  return (
    fields.every((field) => isField(profile[field])) &&
    Array.isArray(profile.missingFields) &&
    profile.missingFields.every((item) => typeof item === "string") &&
    typeof profile.readyToConfirm === "boolean"
  );
}

function isChatResult(value: unknown): value is ChatResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    typeof result.message === "string" &&
    isProfile(result.profile) &&
    Array.isArray(result.suggestedReplies) &&
    result.suggestedReplies.every((item) => typeof item === "string")
  );
}

export async function POST(request: Request) {
  const apiKey = process.env.DASHSCOPE_API_KEY;

  if (!apiKey) {
    return Response.json(
      { error: "尚未配置 DASHSCOPE_API_KEY。" },
      { status: 503 },
    );
  }

  let payload: { messages?: ChatTurn[]; profile?: RequirementsProfile };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return Response.json({ error: "请求内容不是有效 JSON。" }, { status: 400 });
  }

  const messages = Array.isArray(payload.messages)
    ? payload.messages
        .filter(
          (message): message is ChatTurn =>
            (message?.role === "user" || message?.role === "assistant") &&
            typeof message.content === "string",
        )
        .slice(-12)
    : [];

  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return Response.json({ error: "缺少用户消息。" }, { status: 400 });
  }

  const conversation = messages.map((message) => ({
    role: message.role,
    content: message.content,
  }));

  conversation.push({
    role: "user",
    content: `当前需求画像如下，请结合对话更新它，并返回 JSON：\n${JSON.stringify(payload.profile ?? {})}`,
  });

  try {
    const qwenResponse = await fetch(QWEN_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: QWEN_MODEL,
        messages: [{ role: "system", content: systemPrompt }, ...conversation],
        response_format: { type: "json_object" },
        enable_thinking: false,
      }),
    });

    if (!qwenResponse.ok) {
      const detail = await qwenResponse.text();
      console.error("Qwen API error", qwenResponse.status, detail);
      const message =
        qwenResponse.status === 401
          ? "Qwen API Key 无效或没有模型访问权限。"
          : "Qwen 暂时无法响应，请稍后重试。";
      return Response.json({ error: message }, { status: qwenResponse.status });
    }

    const data = (await qwenResponse.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;

    if (!content) {
      throw new Error("Qwen response did not contain message content");
    }

    const result: unknown = JSON.parse(content);
    if (!isChatResult(result)) {
      throw new Error("Qwen response did not match the requirements schema");
    }

    return Response.json(result satisfies ChatResult);
  } catch (error) {
    console.error("PriceLens chat error", error);
    return Response.json(
      { error: "需求解析失败了，请重新发送这条消息。" },
      { status: 502 },
    );
  }
}
