"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type {
  RecommendationDiscovery,
  RequirementsProfile,
  VerificationResult,
  VerifiedRecommendation,
} from "../../lib/requirements";

type Phase = "discovering" | "verifying" | "done" | "error";

const tierText = {
  minimum: "最低充分",
  best_value: "最佳性价比",
  headroom: "适度余量",
};

const actionText = {
  buy_now: "现在买",
  target_price: "达到目标价后买",
  verify_first: "先核验再下单",
  observe: "继续观察",
};

function formatPrice(value: number | null) {
  if (value === null) return "待核验";
  return `¥${value.toLocaleString("zh-CN")}`;
}

function QrPurchaseModal({
  item,
  onClose,
}: {
  item: VerifiedRecommendation;
  onClose: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState("");
  const mobileUrl = item.offer.mobileUrl;

  useEffect(() => {
    if (!mobileUrl) return;
    let active = true;
    QRCode.toDataURL(mobileUrl, {
      width: 320,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#171a17", light: "#fbfcf8" },
    }).then((dataUrl) => {
      if (active) setQrDataUrl(dataUrl);
    });
    return () => { active = false; };
  }, [mobileUrl]);

  return (
    <div className="qr-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="qr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="qr-close" type="button" onClick={onClose} aria-label="关闭二维码">×</button>
        <span className="qr-eyebrow">手机京东扫码</span>
        <h2 id="qr-title">{item.productName}</h2>
        <p>SKU：{item.offer.skuId}</p>
        <div className="qr-image-wrap">
          {qrDataUrl ? <img src={qrDataUrl} alt={`${item.productName} 京东商品二维码`} /> : <i>正在生成二维码…</i>}
        </div>
        <strong>使用京东 App 或手机相机扫码</strong>
        <small>二维码指向京东移动商品页，具体价格和库存以手机打开时为准。</small>
        {mobileUrl && <a href={mobileUrl} target="_blank" rel="noreferrer">在当前设备打开移动商品页 ↗</a>}
      </section>
    </div>
  );
}

function RecommendationCard({ item }: { item: VerifiedRecommendation }) {
  const [showQr, setShowQr] = useState(false);
  const offerVerified =
    item.offer.priceStatus === "confirmed" && item.offer.skuStatus === "confirmed";
  const exactPurchaseLink =
    item.offer.linkStatus === "verified_product" &&
    item.offer.skuStatus === "confirmed";

  return (
    <article className={`verified-card tier-${item.tier}`}>
      <div className="verified-card-topline">
        <span>{tierText[item.tier]}</span>
        <i className={offerVerified ? "evidence-confirmed" : "evidence-pending"}>
          {offerVerified ? "价格与 SKU 已核验" : "仍有待核验项"}
        </i>
      </div>

      <h2>{item.productName}</h2>
      <p className="verified-config">{item.configuration}</p>

      <div className="verified-price">
        <div>
          <span>当前公开价</span>
          <strong>{formatPrice(item.offer.publicPriceCny)}</strong>
        </div>
        {item.offer.conditionalPriceCny !== null && (
          <div>
            <span>条件满足后</span>
            <strong>{formatPrice(item.offer.conditionalPriceCny)}</strong>
          </div>
        )}
      </div>

      <div className="verified-body">
        <div><span>预计体验</span><p>{item.expectedExperience}</p></div>
        <div><span>推荐理由</span><p>{item.fitReason}</p></div>
        <div><span>性能余量</span><p>{item.headroomNote}</p></div>
      </div>

      <div className="action-panel">
        <span>{actionText[item.action]}</span>
        <p>{item.actionReason}</p>
      </div>

      <div className="offer-evidence">
        <div>
          <span>{item.offer.merchant} · {item.offer.sellerType}</span>
          <small>{new Date(item.offer.retrievedAt).toLocaleString("zh-CN")}</small>
        </div>
        {exactPurchaseLink ? (
          <a href={item.offer.sourceUrl} target="_blank" rel="noreferrer">查看证据 ↗</a>
        ) : (
          <span className="evidence-link-blocked">来源未通过商品匹配</span>
        )}
      </div>

      {item.offer.platform === "jd" && item.offer.skuId && exactPurchaseLink ? (
        <div className="purchase-actions">
          <a href={item.offer.purchaseUrl} target="_blank" rel="noreferrer">打开京东商品页 ↗</a>
          <button type="button" onClick={() => setShowQr(true)}>手机扫码</button>
        </div>
      ) : item.offer.platform === "jd" ? (
        <div className="invalid-purchase-link">京东商品名称或 CPU/GPU 配置未通过匹配，已隐藏链接和二维码</div>
      ) : null}

      {item.uncertainties.length > 0 && (
        <details className="uncertainty-details">
          <summary>{item.uncertainties.length} 项不确定因素</summary>
          <ul>{item.uncertainties.map((entry) => <li key={entry}>{entry}</li>)}</ul>
        </details>
      )}
      {showQr && <QrPurchaseModal item={item} onClose={() => setShowQr(false)} />}
    </article>
  );
}

export default function RecommendPage() {
  const [profile, setProfile] = useState<RequirementsProfile | null>(null);
  const [discovery, setDiscovery] = useState<RecommendationDiscovery | null>(null);
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [phase, setPhase] = useState<Phase>("discovering");
  const [error, setError] = useState("");

  useEffect(() => {
    const saved = window.sessionStorage.getItem("priceLensConfirmedProfile");
    if (!saved) {
      setError("没有找到已确认的需求，请返回对话页重新确认。");
      setPhase("error");
      return;
    }

    let parsed: RequirementsProfile;
    try {
      parsed = JSON.parse(saved) as RequirementsProfile;
      setProfile(parsed);
    } catch {
      setError("需求画像已失效，请返回对话页重新确认。");
      setPhase("error");
      return;
    }

    async function runRecommendation() {
      try {
        const discoveryResponse = await fetch("/api/recommend", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profile: parsed }),
        });
        const discoveryData = (await discoveryResponse.json()) as
          RecommendationDiscovery & { error?: string };
        if (!discoveryResponse.ok) {
          throw new Error(discoveryData.error || "联网发现失败。");
        }

        setDiscovery(discoveryData);
        setPhase("verifying");

        const verificationResponse = await fetch("/api/recommend/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            profile: parsed,
            candidates: discoveryData.candidates,
          }),
        });
        const verificationData = (await verificationResponse.json()) as
          VerificationResult & { error?: string };
        if (!verificationResponse.ok) {
          throw new Error(verificationData.error || "候选核验失败。");
        }

        setVerification(verificationData);
        setPhase("done");
      } catch (requestError) {
        setError(requestError instanceof Error ? requestError.message : "推荐流程失败。");
        setPhase("error");
      }
    }

    void runRecommendation();
  }, []);

  const isWorking = phase === "discovering" || phase === "verifying";

  return (
    <main className="recommend-shell">
      <nav className="topbar" aria-label="主导航">
        <a className="brand" href="/" aria-label="返回 PriceLens 对话页">
          <span className="brand-mark" aria-hidden="true"><span /><span /></span>
          <span>PriceLens</span>
        </a>
        <span className="status-pill"><i aria-hidden="true" />完整推荐</span>
      </nav>

      <div className="recommend-content">
        <header className="recommend-header">
          <a href="/">← 返回修改需求</a>
          <span>{isWorking ? "AGENT 正在工作" : "推荐结果"}</span>
          <h1>
            {phase === "discovering" && "正在发现候选机型"}
            {phase === "verifying" && "正在核验配置与价格"}
            {phase === "done" && "适合你的购买方案"}
            {phase === "error" && "这次推荐没有完成"}
          </h1>
          <p>
            {isWorking
              ? "你不需要操作。PriceLens 会完成候选发现、配置核验和价格核验后，再给出最终方案。"
              : verification?.summary || error}
          </p>
        </header>

        {profile && (
          <section className="profile-strip" aria-label="本次分析需求">
            <span>本次需求</span>
            <p>{profile.useCases.value} · {profile.targets.value} · {profile.budget.value}</p>
          </section>
        )}

        {isWorking && (
          <section className="pipeline-progress" aria-live="polite">
            <div className="progress-orbit"><span>P</span><i /><i /></div>
            <div className="pipeline-steps">
              <div className={phase === "discovering" ? "active" : "complete"}>
                <i>{phase === "verifying" ? "✓" : "1"}</i>
                <span><strong>动态发现候选</strong><small>搜索当前机型并对齐性能门槛</small></span>
              </div>
              <div className={phase === "verifying" ? "active" : "pending"}>
                <i>2</i>
                <span><strong>核验配置与 SKU</strong><small>排除配置冲突和性能不足</small></span>
              </div>
              <div className={phase === "verifying" ? "active" : "pending"}>
                <i>3</i>
                <span><strong>核验当前价格</strong><small>检查来源、商家、优惠和获取时间</small></span>
              </div>
            </div>
          </section>
        )}

        {phase === "error" && (
          <section className="recommend-error" role="alert">
            <strong>推荐流程已停止</strong>
            <p>{error}</p>
            <button type="button" onClick={() => window.location.reload()}>重新开始完整推荐</button>
          </section>
        )}

        {phase === "done" && verification && (
          <>
            {verification.recommendations.length > 0 ? (
              <section className="verified-grid">
                {verification.recommendations.map((item) => (
                  <RecommendationCard item={item} key={`${item.tier}-${item.productName}`} />
                ))}
              </section>
            ) : (
              <section className="no-evidence-result">
                <strong>暂时没有达到证据门槛的方案</strong>
                <p>PriceLens 没有用未经核验的低质量结果补齐推荐。你可以稍后重试，或返回补充可访问的商品链接。</p>
              </section>
            )}

            <details className="analysis-trace">
              <summary>查看分析过程</summary>
              <div className="trace-grid">
                <div><span>动态发现</span><strong>{discovery?.candidates.length ?? 0} 个候选</strong></div>
                <div><span>通过核验</span><strong>{verification.recommendations.length} 个方案</strong></div>
                <div><span>已排除</span><strong>{verification.rejectedCount} 个候选</strong></div>
                <div><span>核验时间</span><strong>{new Date(verification.verifiedAt).toLocaleString("zh-CN")}</strong></div>
              </div>
              {verification.rejectedReasons.length > 0 && (
                <ul>{verification.rejectedReasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
              )}
              <p>候选搜索只用于发现；最终卡片中的证据状态以具体来源访问检查为准。</p>
            </details>
          </>
        )}
      </div>
    </main>
  );
}
