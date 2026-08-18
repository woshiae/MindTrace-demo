"use client";

import cytoscape, { type Core } from "cytoscape";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  KnowledgeConcept,
  KnowledgeConceptDetail,
  KnowledgeGraph,
  KnowledgeMergeCandidate,
  KnowledgeRelation,
} from "../lib/knowledge-base-types";

type ViewMode = "core" | "standard" | "complete";

function displayText(value: string): string {
  return value.normalize("NFKC");
}

function relationLabel(value: string): string {
  const labels: Record<string, string> = {
    uses: "使用",
    supports: "支持",
    contrasts: "对比",
    extends: "扩展",
    prerequisite: "前置",
    guides: "指导",
    part_of: "属于",
    evaluates: "评估",
    causes: "导致",
    related_to: "相关",
  };
  return labels[value] || value.replaceAll("_", " ");
}

function levelLabel(value: KnowledgeConcept["abstraction_level"]): string {
  return value === "core" ? "核心" : value === "detail" ? "细节" : "支撑";
}

function ConceptBody({ concept }: { concept: KnowledgeConceptDetail | KnowledgeConcept }) {
  const formulae = concept.formulae || [];
  return (
    <>
      {concept.definition && <div className="graph-detail-block"><strong>定义</strong><p>{displayText(concept.definition)}</p></div>}
      {concept.core_idea && <div className="graph-detail-block"><strong>核心思想</strong><p>{displayText(concept.core_idea)}</p></div>}
      {concept.explanation && <div className="graph-detail-block"><strong>解释</strong><p>{displayText(concept.explanation)}</p></div>}
      {concept.mechanism_steps?.length > 0 && <div className="graph-detail-block"><strong>机制</strong><ol>{concept.mechanism_steps.map((step) => <li key={step}>{displayText(step)}</li>)}</ol></div>}
      {concept.key_points?.length > 0 && <div className="graph-detail-block"><strong>关键结论</strong><ul>{concept.key_points.map((point) => <li key={point}>{displayText(point)}</li>)}</ul></div>}
      {formulae.length > 0 && <div className="graph-detail-block"><strong>公式</strong>{formulae.map((formula) => <code key={formula.expression}>{displayText(formula.expression)}</code>)}</div>}
    </>
  );
}

export function KnowledgeGraphResult({
  graph,
  scopeLabel,
  sourceOptions = [],
  selectedSourceId = "",
  onSelectSource,
}: {
  graph: KnowledgeGraph;
  scopeLabel?: string;
  sourceOptions?: Array<{ id: string; label: string }>;
  selectedSourceId?: string;
  onSelectSource?: (sourceId: string) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [activeGraph, setActiveGraph] = useState(graph);
  const [viewMode, setViewMode] = useState<ViewMode>("standard");
  const [selectedId, setSelectedId] = useState(graph.nodes[0]?.id || "");
  const [candidates, setCandidates] = useState<KnowledgeMergeCandidate[]>([]);
  const [candidateError, setCandidateError] = useState("");
  const [decisionBusy, setDecisionBusy] = useState("");
  const [detailResult, setDetailResult] = useState<{
    id: string;
    detail: KnowledgeConceptDetail | null;
    error: string;
  } | null>(null);

  const visibleNodes = useMemo(() => {
    const filtered = activeGraph.nodes.filter((node) => (
      viewMode === "complete"
      || (viewMode === "standard" && node.abstraction_level !== "detail")
      || (viewMode === "core" && node.abstraction_level === "core")
    ));
    return filtered.length ? filtered : activeGraph.nodes;
  }, [activeGraph.nodes, viewMode]);

  const visibleIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes]);
  const visibleEdges = useMemo(
    () => activeGraph.edges.filter((edge) => (
      visibleIds.has(edge.source_concept_id) && visibleIds.has(edge.target_concept_id)
    )),
    [activeGraph.edges, visibleIds],
  );
  const selectedNode = useMemo(
    () => visibleNodes.find((node) => node.id === selectedId) || visibleNodes[0],
    [visibleNodes, selectedId],
  );

  const refreshCandidates = useCallback(async () => {
    if (activeGraph.id !== "personal_default") {
      setCandidates([]);
      setCandidateError("");
      return;
    }
    try {
      const response = await fetch("/api/knowledge-base/merge-candidates?status=pending", { cache: "no-store" });
      const data = await response.json() as { candidates?: KnowledgeMergeCandidate[]; error?: string };
      if (!response.ok) throw new Error(data.error || "合并候选读取失败。");
      setCandidates(data.candidates || []);
      setCandidateError("");
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : "合并候选读取失败。");
    }
  }, [activeGraph.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshCandidates(), 0);
    return () => window.clearTimeout(timer);
  }, [activeGraph.id, refreshCandidates]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const cy = cytoscape({
      container: canvasRef.current,
      elements: [
        ...visibleNodes.map((node) => ({
          data: {
            id: node.id,
            label: displayText(node.canonical_name),
            kind: node.kind,
            level: node.abstraction_level,
          },
        })),
        ...visibleEdges.map((edge) => ({
          data: {
            id: edge.id,
            source: edge.source_concept_id,
            target: edge.target_concept_id,
            label: relationLabel(edge.relation_type),
          },
        })),
      ],
      style: [
        {
          selector: "node",
          style: {
            "background-color": "#b7f15b",
            "border-color": "#2f382c",
            "border-width": 2,
            color: "#263024",
            label: "data(label)",
            "font-family": "Inter, system-ui, sans-serif",
            "font-size": 11,
            "font-weight": "bold",
            "text-max-width": "92px",
            "text-wrap": "wrap",
            "text-valign": "bottom",
            "text-margin-y": 9,
            height: 37,
            width: 37,
          },
        },
        { selector: "node[level = 'core']", style: { height: 48, width: 48, "background-color": "#263024", "border-color": "#b7f15b", color: "#263024" } },
        { selector: "node[level = 'detail']", style: { height: 28, width: 28, "background-color": "#d9dfd4", "border-color": "#9aa497" } },
        { selector: "node:selected", style: { "border-width": 5, "border-color": "#79a94e" } },
        {
          selector: "edge",
          style: {
            "curve-style": "bezier",
            "line-color": "#aab3a5",
            "target-arrow-color": "#667361",
            "target-arrow-shape": "triangle",
            width: 1.5,
            label: "data(label)",
            color: "#737d6f",
            "font-size": 8,
            "text-background-color": "#fbfcf8",
            "text-background-opacity": 0.9,
            "text-background-padding": "3px",
          },
        },
      ],
      layout: { name: "cose", animate: false, fit: true, padding: 44, nodeRepulsion: () => 9000 },
      minZoom: 0.55,
      maxZoom: 2.2,
    });
    cy.on("tap", "node", (event) => setSelectedId(event.target.id()));
    const initialId = selectedNode?.id || visibleNodes[0]?.id;
    if (initialId) cy.getElementById(initialId).select();
    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [selectedNode?.id, visibleEdges, visibleNodes]);

  useEffect(() => {
    if (!selectedNode?.id) return;
    const controller = new AbortController();
    void fetch(`/api/knowledge-base/concept?id=${encodeURIComponent(selectedNode.id)}&graphId=${encodeURIComponent(activeGraph.id)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const data = await response.json() as KnowledgeConceptDetail & { error?: string };
        if (!response.ok) throw new Error(data.error || "概念详情读取失败。");
        setDetailResult({ id: selectedNode.id, detail: data, error: "" });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setDetailResult({
          id: selectedNode.id,
          detail: null,
          error: error instanceof Error ? error.message : "概念详情读取失败。",
        });
      });
    return () => controller.abort();
  }, [activeGraph.id, selectedId, selectedNode?.id]);

  const detail = detailResult?.id === selectedNode?.id ? detailResult.detail : null;
  const detailError = detailResult?.id === selectedNode?.id ? detailResult.error : "";

  function chooseConcept(id: string) {
    setSelectedId(id);
    const node = cyRef.current?.getElementById(id);
    if (node?.length) {
      cyRef.current?.nodes().unselect();
      node.select();
      cyRef.current?.animate({ center: { eles: node }, duration: 240 });
    }
  }

  async function decideCandidate(candidate: KnowledgeMergeCandidate, action: "accept" | "reject") {
    setDecisionBusy(candidate.id);
    setCandidateError("");
    try {
      const response = await fetch(`/api/knowledge-base/merge-candidates?id=${encodeURIComponent(candidate.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await response.json() as { detail?: string; error?: string };
      if (!response.ok) throw new Error(data.error || data.detail || "候选处理失败。");
      if (action === "accept") {
        const graphResponse = await fetch("/api/knowledge-base/personal-graph", { cache: "no-store" });
        if (!graphResponse.ok) throw new Error("个人图谱刷新失败。");
        setActiveGraph(await graphResponse.json() as KnowledgeGraph);
      }
      await refreshCandidates();
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : "候选处理失败。");
    } finally {
      setDecisionBusy("");
    }
  }

  const revision = Number(activeGraph.metadata.revision || 0);

  return (
    <section className="knowledge-graph-result" aria-labelledby="knowledge-graph-title">
      <header className="graph-result-heading">
        <div>
          <span>{activeGraph.id === "personal_default" ? `PERSONAL KNOWLEDGE GRAPH · REVISION ${revision}` : "DOCUMENT KNOWLEDGE GRAPH"}</span>
          <h2 id="knowledge-graph-title">{scopeLabel || "你的个人知识图谱"}</h2>
        </div>
        <div className="graph-heading-actions">
          {onSelectSource && (
            <label className="graph-scope-picker">
              <span>显示范围</span>
              <select value={selectedSourceId} onChange={(event) => onSelectSource(event.target.value)}>
                <option value="">全部文档</option>
                {sourceOptions.map((source) => <option value={source.id} key={source.id}>{displayText(source.label)}</option>)}
              </select>
            </label>
          )}
          <div className="graph-counts" aria-label="图谱统计">
            <span><strong>{activeGraph.counts.sources}</strong>文档</span>
            <span><strong>{activeGraph.counts.concepts}</strong>概念</span>
            <span><strong>{activeGraph.counts.mentions}</strong>引用</span>
          </div>
        </div>
      </header>

      <div className="graph-view-toolbar" aria-label="图谱显示粒度">
        <div><strong>显示粒度</strong><small>细节仍然保存在知识库中</small></div>
        <div>
          {(["core", "standard", "complete"] as ViewMode[]).map((mode) => (
            <button className={viewMode === mode ? "active" : ""} type="button" key={mode} onClick={() => setViewMode(mode)}>
              {mode === "core" ? "核心" : mode === "standard" ? "标准" : "完整"}
            </button>
          ))}
        </div>
        <span>当前显示 {visibleNodes.length}/{activeGraph.nodes.length} 个节点</span>
      </div>

      <div className="graph-workspace">
        <div className="graph-canvas-panel">
          <div className="graph-canvas" ref={canvasRef} role="img" aria-label="可交互个人知识图谱，点击节点查看来源" />
          <p>拖动节点调整位置 · 滚轮缩放 · 点击节点查看跨文档证据</p>
        </div>

        <aside className="graph-detail" aria-live="polite">
          {selectedNode ? (
            <>
              <div className="graph-detail-title">
                <span>概念详情 · {selectedNode.kind} · {levelLabel(selectedNode.abstraction_level)}</span>
                <h3>{displayText(selectedNode.canonical_name)}</h3>
                <i>{Math.round(selectedNode.importance_score * 100)} 分</i>
              </div>
              <ConceptBody concept={detail || selectedNode} />
              {detailError && <p className="graph-detail-error">{detailError}</p>}
              {!detail && !detailError && <p className="graph-detail-loading">正在读取原文引用…</p>}
              {detail?.mentions?.length ? (
                <div className="mention-list">
                  <strong>原文证据 · {new Set(detail.mentions.map((mention) => mention.source_id)).size} 份文档</strong>
                  {detail.mentions.map((mention) => {
                    const firstBox = mention.bbox?.[0]?.bbox;
                    const page = mention.page_start || mention.bbox?.[0]?.page_no || 1;
                    return (
                      <article key={mention.id}>
                        <p>{displayText(mention.excerpt)}</p>
                        <div>
                          <span>{mention.source_id.slice(0, 12)} · 第 {page} 页{firstBox ? ` · 坐标 ${firstBox.map(Math.round).join(", ")}` : ""}</span>
                          <a href={`/api/knowledge-base/content?sourceId=${encodeURIComponent(mention.source_id)}#page=${page}`} target="_blank" rel="noreferrer">打开原文 →</a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : null}
            </>
          ) : <p className="graph-detail-loading">图谱中暂时没有可展示的概念。</p>}
        </aside>
      </div>

      {(candidates.length > 0 || candidateError) && (
        <section className="merge-candidate-panel" aria-labelledby="merge-candidate-title">
          <div className="result-section-title"><span id="merge-candidate-title">待确认的概念合并</span><small>{candidates.length} 项</small></div>
          <p>系统没有擅自合并这些相似概念。确认前，两侧节点和原文证据都会独立保留。</p>
          {candidateError && <p className="graph-detail-error">{candidateError}</p>}
          <div className="merge-candidate-list">
            {candidates.map((candidate) => (
              <article key={candidate.id}>
                <div><strong>{displayText(candidate.left_name)}</strong><span>可能等同于</span><strong>{displayText(candidate.right_name)}</strong></div>
                <small>{candidate.similarity === null ? "规则候选" : `名称相似度 ${Math.round(candidate.similarity * 100)}%`}</small>
                <div className="candidate-actions">
                  <button type="button" disabled={decisionBusy === candidate.id} onClick={() => void decideCandidate(candidate, "reject")}>保持独立</button>
                  <button type="button" disabled={decisionBusy === candidate.id} onClick={() => void decideCandidate(candidate, "accept")}>{decisionBusy === candidate.id ? "处理中…" : "确认合并"}</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {visibleEdges.length > 0 && (
        <div className="graph-relation-list">
          <div className="result-section-title"><span>当前视图中的知识关系</span><small>{visibleEdges.length} 条</small></div>
          {visibleEdges.map((edge: KnowledgeRelation) => (
            <article key={edge.id}>
              <button type="button" onClick={() => chooseConcept(edge.source_concept_id)}>{displayText(edge.source_name)}</button>
              <span>{relationLabel(edge.relation_type)} →</span>
              <button type="button" onClick={() => chooseConcept(edge.target_concept_id)}>{displayText(edge.target_name)}</button>
              <p>{displayText(edge.explanation)}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
