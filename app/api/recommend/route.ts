import type {
  CandidateClue,
  RecommendationDiscovery,
  RequirementsProfile,
} from "../../../lib/requirements";

const QWEN_ENDPOINT =
  "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isCandidate(value: unknown): value is CandidateClue {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    isString(item.brand) &&
    isString(item.model) &&
    isString(item.configurationClue) &&
    isString(item.expectedFit) &&
    isString(item.priceClue) &&
    (item.overkillRisk === "low" ||
      item.overkillRisk === "medium" ||
      item.overkillRisk === "high") &&
    isString(item.discoveryNote)
  );
}

function parseDiscovery(value: unknown): Omit<RecommendationDiscovery, "searchedAt" | "evidenceStatus"> {
  if (!value || typeof value !== "object") {
    throw new Error("Discovery response is not an object");
  }
  const result = value as Record<string, unknown>;
  const threshold = result.performanceThreshold as Record<string, unknown> | undefined;
  if (
    !isString(result.summary) ||
    !threshold ||
    !isString(threshold.gpu) ||
    !isString(threshold.cpu) ||
    !isString(threshold.memory) ||
    !isString(threshold.storage) ||
    !Array.isArray(result.candidates)
  ) {
    throw new Error("Discovery response does not match schema");
  }

  const candidates = result.candidates.filter(isCandidate).slice(0, 6);
  if (!candidates.length) throw new Error("No candidate clues were returned");

  return {
    summary: result.summary,
    performanceThreshold: {
      gpu: threshold.gpu,
      cpu: threshold.cpu,
      memory: threshold.memory,
      storage: threshold.storage,
    },
    candidates,
  };
}

export async function POST(request: Request) {
  const apiKey = process.env.DASHSCOPE_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "尚未配置 DASHSCOPE_API_KEY。" }, { status: 503 });
  }

  let profile: RequirementsProfile;
  try {
    const payload = (await request.json()) as { profile?: RequirementsProfile };
    if (!payload.profile) throw new Error("missing profile");
    profile = payload.profile;
  } catch {
    return Response.json({ error: "缺少已确认的需求画像。" }, { status: 400 });
  }

  const prompt = `你是 PriceLens 的候选发现 Agent。请根据下面已经确认的电脑购买需求，强制联网搜索中国大陆市场当前在售或近期发布的候选机型。

这一阶段只做候选发现，不把搜索摘要当作最终证据：
- 先将用途体验转成保守的 CPU、GPU、内存和存储性能门槛。
- 动态发现候选，不使用固定白名单。
- 返回 4 到 6 个值得进入下一轮官方配置和 SKU 核验的机型系列。
- 不生成商品购买链接，不声称价格或配置已经确认。
- priceClue 只能写搜索中出现的大致公开价位，并明确“待核验”；没有可靠线索就写“价格待核验”。
- configurationClue 和 discoveryNote 必须使用“搜索线索显示”“可能”等审慎措辞。
- 只返回合法 JSON，不要使用 Markdown。

需求画像：
${JSON.stringify(profile)}

返回结构：
{
  "summary": "本次候选发现的简短结论",
  "performanceThreshold": {
    "gpu": "GPU性能门槛",
    "cpu": "CPU性能门槛",
    "memory": "内存门槛",
    "storage": "存储门槛"
  },
  "candidates": [
    {
      "brand": "品牌",
      "model": "机型系列",
      "configurationClue": "可能的目标配置线索，待核验",
      "expectedFit": "为什么值得进一步核验",
      "priceClue": "大致价位线索或价格待核验",
      "overkillRisk": "low|medium|high",
      "discoveryNote": "关键不确定性"
    }
  ]
}`;

  try {
    const response = await fetch(QWEN_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "qwen3.7-plus",
        messages: [
          { role: "system", content: "你负责联网发现候选，只输出 JSON。" },
          { role: "user", content: prompt },
        ],
        enable_thinking: false,
        enable_search: true,
        search_options: { forced_search: true },
        response_format: { type: "json_object" },
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      console.error("Qwen discovery API error", response.status, detail);
      return Response.json(
        { error: "联网发现暂时不可用，请稍后重试。" },
        { status: response.status },
      );
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("Missing discovery content");

    const parsed = parseDiscovery(JSON.parse(content));
    const result: RecommendationDiscovery = {
      ...parsed,
      searchedAt: new Date().toISOString(),
      evidenceStatus: "discovery_only",
    };
    return Response.json(result);
  } catch (error) {
    console.error("PriceLens discovery error", error);
    return Response.json(
      { error: "候选结果结构异常，请重新开始分析。" },
      { status: 502 },
    );
  }
}
