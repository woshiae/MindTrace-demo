import type {
  CandidateClue,
  RequirementsProfile,
  VerificationResult,
  VerifiedOffer,
  VerifiedRecommendation,
} from "../../../../lib/requirements";

const QWEN_ENDPOINT =
  "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeCommerceLink(value: string) {
  const url = new URL(value);
  const hostname = url.hostname.toLowerCase();
  const isJd = hostname === "item.jd.com" || hostname === "item.m.jd.com" || hostname.endsWith(".jd.com");
  const skuMatch =
    url.pathname.match(/^\/(\d+)\.html$/) ??
    url.pathname.match(/^\/product\/(\d+)\.html$/);
  const skuId = skuMatch?.[1] ?? null;

  if (isJd && skuId) {
    return {
      platform: "jd" as const,
      skuId,
      purchaseUrl: `https://item.jd.com/${skuId}.html`,
      mobileUrl: `https://item.m.jd.com/product/${skuId}.html`,
    };
  }

  return {
    platform: isJd ? "jd" as const : "other" as const,
    skuId: null,
    purchaseUrl: value,
    mobileUrl: null,
  };
}

function parseOffer(value: unknown): VerifiedOffer {
  if (!value || typeof value !== "object") throw new Error("Invalid offer");
  const offer = value as Record<string, unknown>;
  if (
    !isNullableNumber(offer.publicPriceCny) ||
    !isNullableNumber(offer.conditionalPriceCny) ||
    !isString(offer.merchant) ||
    !isString(offer.sellerType) ||
    !isString(offer.sourceTitle) ||
    !isString(offer.sourceUrl) ||
    !isHttpUrl(offer.sourceUrl) ||
    !isString(offer.retrievedAt) ||
    (offer.priceStatus !== "confirmed" &&
      offer.priceStatus !== "conditional" &&
      offer.priceStatus !== "unverified") ||
    (offer.skuStatus !== "confirmed" &&
      offer.skuStatus !== "unverified" &&
      offer.skuStatus !== "conflicting")
  ) {
    throw new Error("Offer does not match schema");
  }
  const sourceUrl = String(offer.sourceUrl);
  const commerceLink = normalizeCommerceLink(sourceUrl);
  return {
    publicPriceCny: offer.publicPriceCny as number | null,
    conditionalPriceCny: offer.conditionalPriceCny as number | null,
    merchant: String(offer.merchant),
    sellerType: String(offer.sellerType),
    sourceTitle: String(offer.sourceTitle),
    sourceUrl,
    ...commerceLink,
    linkStatus: "unverified",
    retrievedAt: String(offer.retrievedAt),
    priceStatus: offer.priceStatus as VerifiedOffer["priceStatus"],
    skuStatus: offer.skuStatus as VerifiedOffer["skuStatus"],
  };
}

function parseRecommendation(value: unknown): VerifiedRecommendation {
  if (!value || typeof value !== "object") throw new Error("Invalid recommendation");
  const item = value as Record<string, unknown>;
  const tiers = ["minimum", "best_value", "headroom"];
  const actions = ["buy_now", "target_price", "verify_first", "observe"];
  if (
    !tiers.includes(String(item.tier)) ||
    !isString(item.productName) ||
    !isString(item.configuration) ||
    !isString(item.expectedExperience) ||
    !isString(item.fitReason) ||
    !isString(item.headroomNote) ||
    !actions.includes(String(item.action)) ||
    !isString(item.actionReason) ||
    !Array.isArray(item.uncertainties) ||
    !item.uncertainties.every((entry) => typeof entry === "string")
  ) {
    throw new Error("Recommendation does not match schema");
  }
  return {
    tier: item.tier as VerifiedRecommendation["tier"],
    productName: item.productName,
    configuration: item.configuration,
    expectedExperience: item.expectedExperience,
    fitReason: item.fitReason,
    headroomNote: item.headroomNote,
    action: item.action as VerifiedRecommendation["action"],
    actionReason: item.actionReason,
    uncertainties: item.uncertainties,
    offer: parseOffer(item.offer),
  };
}

function compactText(value: string) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function hardwareTokens(value: string) {
  const patterns = [
    /rtx\s*\d{4}(?:\s*ti)?/gi,
    /(?:core\s*)?ultra\s*[579]\s*\d{3}[a-z]*/gi,
    /i[3579][ -]?\d{4,5}[a-z]*/gi,
    /r[3579]\s*[- ]?\d{4}[a-z]*/gi,
    /ryzen\s*[3579]\s*\d{4}[a-z]*/gi,
  ];
  return [...new Set(patterns.flatMap((pattern) => value.match(pattern) ?? []).map(compactText))];
}

async function inspectSource(item: VerifiedRecommendation) {
  try {
    const response = await fetch(item.offer.sourceUrl, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; PriceLens/0.1; +https://localhost)",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return {
        reachable: false,
        productMatch: false,
        configurationMatch: false,
        priceMatch: false,
      };
    }

    const pageText = compactText((await response.text()).slice(0, 500_000));
    const productName = compactText(item.productName);
    const expectedHardware = hardwareTokens(item.configuration);
    const matchedHardware = expectedHardware.filter((token) => pageText.includes(token));
    const price = item.offer.publicPriceCny;
    return {
      reachable: true,
      productMatch: productName.length > 3 && pageText.includes(productName),
      configurationMatch:
        expectedHardware.length >= 2 && matchedHardware.length === expectedHardware.length,
      priceMatch:
        price !== null &&
        (pageText.includes(String(price)) ||
          pageText.includes(String(price * 100))),
    };
  } catch {
    return {
      reachable: false,
      productMatch: false,
      configurationMatch: false,
      priceMatch: false,
    };
  }
}

export async function POST(request: Request) {
  const apiKey = process.env.DASHSCOPE_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "尚未配置 DASHSCOPE_API_KEY。" }, { status: 503 });
  }

  let payload: { profile?: RequirementsProfile; candidates?: CandidateClue[] };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return Response.json({ error: "核验请求不是有效 JSON。" }, { status: 400 });
  }

  if (!payload.profile || !Array.isArray(payload.candidates) || !payload.candidates.length) {
    return Response.json({ error: "缺少需求画像或候选线索。" }, { status: 400 });
  }

  const prompt = `你是 PriceLens 的候选深度核验 Agent。请根据需求和候选线索，强制联网搜索当前公开商品页、品牌官网与可信性能资料，最多返回三档达到证据门槛的方案。

严格规则：
1. 必须核对具体 CPU、GPU、内存、硬盘组合，不把不同配置当成同一 SKU。
2. sourceUrl 必须是本轮搜索实际看到的具体品牌页或商品页，不得编造链接，不得使用搜索结果页链接。
   如果来源是京东，必须返回形如 https://item.jd.com/数字SKU.html 或 https://item.m.jd.com/product/数字SKU.html 的具体商品链接；没有具体数字 SKU 就不要将它作为可购买方案。
3. publicPriceCny 只填写当前页面明确展示的公开价格；没有就填 null。
4. conditionalPriceCny 只填写有明确公开条件的优惠价；国补、会员或地区资格未经确认时不得算入公开价。
5. priceStatus 只有价格和来源明确时为 confirmed；有前提时为 conditional；否则为 unverified。
6. skuStatus 只有页面配置与推荐配置一致时为 confirmed；缺失为 unverified；冲突为 conflicting。
7. 无法达到要求时少推荐，不得为了凑三款而补齐。
8. retrievedAt 使用当前时间的 ISO 8601 字符串。
9. 只返回合法 JSON，不使用 Markdown。

需求：${JSON.stringify(payload.profile)}
候选：${JSON.stringify(payload.candidates.slice(0, 6))}

返回结构：
{
  "summary": "核验结论",
  "recommendations": [{
    "tier": "minimum|best_value|headroom",
    "productName": "标准化产品名称",
    "configuration": "CPU / GPU / 内存 / 硬盘 / 屏幕",
    "expectedExperience": "对目标用途的预计体验",
    "fitReason": "为什么满足需求",
    "headroomNote": "性能余量说明",
    "action": "buy_now|target_price|verify_first|observe",
    "actionReason": "行动建议与触发条件",
    "uncertainties": ["仍未确认的事项"],
    "offer": {
      "publicPriceCny": 6999,
      "conditionalPriceCny": null,
      "merchant": "商家",
      "sellerType": "自营/官方旗舰店/其他",
      "sourceTitle": "页面标题",
      "sourceUrl": "https://具体页面",
      "retrievedAt": "ISO时间",
      "priceStatus": "confirmed|conditional|unverified",
      "skuStatus": "confirmed|unverified|conflicting"
    }
  }],
  "rejectedCount": 3,
  "rejectedReasons": ["排除原因"]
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
          { role: "system", content: "你负责联网核验商品与证据，只输出 JSON。" },
          { role: "user", content: prompt },
        ],
        enable_thinking: false,
        enable_search: true,
        search_options: { forced_search: true },
        response_format: { type: "json_object" },
      }),
    });

    if (!response.ok) {
      console.error("Qwen verification API error", response.status, await response.text());
      return Response.json({ error: "候选核验暂时不可用。" }, { status: response.status });
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("Missing verification content");

    const raw = JSON.parse(content) as Record<string, unknown>;
    const parsedRecommendations = Array.isArray(raw.recommendations)
      ? raw.recommendations
          .flatMap((item) => {
            try {
              return [parseRecommendation(item)];
            } catch {
              return [];
            }
          })
          .slice(0, 3)
      : [];

    const sourceChecks = await Promise.all(
      parsedRecommendations.map((item) => inspectSource(item)),
    );

    const recommendations = parsedRecommendations
      .map((item, index) => {
        const source = sourceChecks[index];
        const exactProduct = source.productMatch && source.configurationMatch;
        if (exactProduct && source.priceMatch) {
          return {
            ...item,
            offer: {
              ...item.offer,
              linkStatus: "verified_product" as const,
            },
          };
        }

        const sourceProblem = !source.reachable
          ? "来源页面访问检查未通过"
          : !source.productMatch
            ? "来源页面未能自动确认机型一致性"
            : !source.configurationMatch
              ? "来源页面未能同时确认 CPU 与 GPU 配置一致性"
            : "来源页面未能自动确认当前公开价格";
        return {
          ...item,
          action: "verify_first" as const,
          actionReason: "来源证据尚未完全通过自动检查，需要再次核验后再下单。",
          uncertainties: [...item.uncertainties, sourceProblem],
          offer: {
            ...item.offer,
            priceStatus: "unverified" as const,
            skuStatus: exactProduct
              ? item.offer.skuStatus
              : "unverified" as const,
            linkStatus: exactProduct
              ? "verified_product" as const
              : "unverified" as const,
          },
        };
      })
      .filter((item) => item.offer.skuStatus !== "conflicting");

    const result: VerificationResult = {
      summary: isString(raw.summary) ? raw.summary : "已完成候选核验。",
      recommendations,
      rejectedCount:
        typeof raw.rejectedCount === "number" ? raw.rejectedCount : 0,
      rejectedReasons: Array.isArray(raw.rejectedReasons)
        ? raw.rejectedReasons.filter((item): item is string => typeof item === "string")
        : [],
      verifiedAt: new Date().toISOString(),
    };
    return Response.json(result);
  } catch (error) {
    console.error("PriceLens verification error", error);
    return Response.json(
      { error: "核验结果结构异常，请重新开始推荐。" },
      { status: 502 },
    );
  }
}
