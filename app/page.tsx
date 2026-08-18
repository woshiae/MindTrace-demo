"use client";

import { ChangeEvent, DragEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { ParsedDocument } from "../lib/document-parser";
import type { DocumentProfile, MaterialAnalysisResponse } from "../lib/ai/schemas";
import type { KnowledgeBuildJob, KnowledgeGraph, KnowledgeSource } from "../lib/knowledge-base-types";
import { KnowledgeGraphResult } from "./knowledge-graph-result";

type MaterialKind = "论文" | "课程资料" | "PPT" | "作业" | "项目" | "其他";
type ParseStatus = "parsing" | "ready" | "error";
type EvidenceLevel = "learned" | "applied" | "created";
type KnowledgeStatus = "idle" | "uploading" | "building" | "done" | "error";

const browserKnowledgeBaseUrl = (
  process.env.NEXT_PUBLIC_MINDTRACE_KB_URL || "http://127.0.0.1:8000"
).replace(/\/$/, "");

type Material = {
  id: string;
  file: File;
  kind: MaterialKind;
  evidenceLevel: EvidenceLevel;
  note: string;
  status: ParseStatus;
  parsed?: ParsedDocument;
  error?: string;
  sourceId?: string;
  graphId?: string;
};

const materialKinds: MaterialKind[] = ["论文", "课程资料", "PPT", "作业", "项目", "其他"];
const evidenceLevels: Array<{ value: EvidenceLevel; label: string }> = [
  { value: "learned", label: "学习资料" },
  { value: "applied", label: "实践材料" },
  { value: "created", label: "我的产出" },
];

const documentTypeByKind: Record<MaterialKind, "paper" | "course_material" | "slides" | "assignment" | "project" | "other"> = {
  论文: "paper",
  课程资料: "course_material",
  PPT: "slides",
  作业: "assignment",
  项目: "project",
  其他: "other",
};

function inferKind(fileName: string): MaterialKind {
  const name = fileName.toLowerCase();
  if (name.endsWith(".pptx")) return "PPT";
  if (name.includes("作业") || name.includes("assignment")) return "作业";
  if (name.includes("项目") || name.includes("project")) return "项目";
  if (name.includes("教材") || name.includes("课件") || name.includes("textbook")) return "课程资料";
  return "论文";
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function responseJson<T>(response: Response, fallback: string): Promise<T> {
  const data = await response.json() as T & { error?: string; detail?: string };
  if (!response.ok) throw new Error(data.error || data.detail || fallback);
  return data;
}

function FileGlyph({ extension }: { extension: string }) {
  return <span className="file-glyph" aria-hidden="true">{extension.slice(0, 4) || "DOC"}</span>;
}

function ParseResult({ material }: { material: Material }) {
  if (material.status === "parsing") {
    return <div className="parse-result is-parsing"><span className="parse-spinner" aria-hidden="true" /><p>正在提取文件中的文字…</p></div>;
  }

  if (material.status === "error") {
    return <div className="parse-result is-error"><strong>解析失败</strong><p>{material.error}</p></div>;
  }

  return (
    <details className="parse-result is-ready">
      <summary><span><i aria-hidden="true">✓</i>文字已提取</span><strong>{material.parsed?.characterCount.toLocaleString()} 字</strong></summary>
      <p>{material.parsed?.preview}{(material.parsed?.text.length ?? 0) > 180 ? "…" : ""}</p>
    </details>
  );
}

function DocumentProfileResult({ result }: { result: MaterialAnalysisResponse }) {
  const profile: DocumentProfile = result.profile;
  return (
    <section className="document-result" aria-labelledby="document-result-title">
      <div className="document-result-heading">
        <div><span>DOCUMENT KNOWLEDGE NOTES</span><h2 id="document-result-title">{profile.documentProfile.title}</h2></div>
        <div className="coverage-badge"><i aria-hidden="true" />分析 {result.processing.analyzedChunks}/{result.processing.totalChunks} 个文本块{result.processing.synthesis === "local_fallback" ? " · 本地合并" : ""}</div>
      </div>
      <p className="document-summary">{profile.documentProfile.summary}</p>

      <div className="result-section">
        <div className="result-section-title"><span>知识主题</span><small>{profile.knowledgeTopics.length} 项</small></div>
        <div className="knowledge-tags">
          {profile.knowledgeTopics.map((topic) => <span key={topic.title}>{topic.title}<i>{topic.category}</i></span>)}
        </div>
      </div>

      <div className="knowledge-topic-list">
        {profile.knowledgeTopics.map((topic, topicIndex) => (
          <article className="knowledge-topic-card" key={topic.title}>
            <header>
              <span>{String(topicIndex + 1).padStart(2, "0")}</span>
              <div><small>{topic.category}</small><h3>{topic.title}</h3></div>
              <i>{topic.importance === "core" ? "核心" : "补充"}</i>
            </header>

            {topic.definition && <div className="knowledge-definition"><strong>它是什么</strong><p>{topic.definition}</p></div>}
            {topic.coreIdea && <div className="knowledge-core"><strong>核心思想</strong><p>{topic.coreIdea}</p></div>}
            {topic.explanation && <p className="knowledge-explanation">{topic.explanation}</p>}

            {topic.mechanismSteps.length > 0 && (
              <div className="knowledge-block">
                <strong>机制链路</strong>
                <div className="mechanism-flow">{topic.mechanismSteps.map((step, index) => <span key={`${topic.title}-step-${index}`}>{step}</span>)}</div>
              </div>
            )}

            {topic.formulas.map((formula, index) => (
              <div className="formula-card" key={`${topic.title}-formula-${index}`}>
                <strong>公式</strong><code>{formula.expression}</code><p>{formula.explanation}</p>
                {formula.variables.length > 0 && <dl>{formula.variables.map((variable) => <div key={`${formula.expression}-${variable.symbol}`}><dt>{variable.symbol}</dt><dd>{variable.meaning}</dd></div>)}</dl>}
              </div>
            ))}

            <div className="knowledge-detail-grid">
              {topic.keyPoints.length > 0 && <div className="knowledge-block"><strong>关键结论</strong><ul>{topic.keyPoints.map((point) => <li key={point}>{point}</li>)}</ul></div>}
              {topic.comparisons.length > 0 && <div className="knowledge-block"><strong>对比</strong>{topic.comparisons.map((comparison) => <div className="comparison-row" key={`${comparison.against}-${comparison.difference}`}><b>vs. {comparison.against}</b><p>{comparison.difference}</p><small>{comparison.implication}</small></div>)}</div>}
              {topic.examples.length > 0 && <div className="knowledge-block"><strong>例子</strong><ul>{topic.examples.map((example) => <li key={example}>{example}</li>)}</ul></div>}
              {topic.boundaries.length > 0 && <div className="knowledge-block boundary-block"><strong>适用条件与边界</strong><ul>{topic.boundaries.map((boundary) => <li key={boundary}>{boundary}</li>)}</ul></div>}
            </div>

            {topic.sourceReferences.length > 0 && <details className="knowledge-sources"><summary>来源定位</summary>{topic.sourceReferences.map((source) => <p key={`${source.chunkId}-${source.location}`}><span>{source.location}</span>{source.excerpt}</p>)}</details>}
          </article>
        ))}
        {!profile.knowledgeTopics.length && <p className="empty-result">选中的文本块中暂未提取到足够具体的知识内容。</p>}
      </div>

      {(profile.conceptRelations.length > 0 || profile.openQuestions.length > 0) && <div className="knowledge-secondary-grid">
        {profile.conceptRelations.length > 0 && <div className="result-section"><div className="result-section-title"><span>知识连接</span></div><div className="relation-list">{profile.conceptRelations.map((relation) => <div key={`${relation.source}-${relation.target}`}><strong>{relation.source} → {relation.target}</strong><p>{relation.explanation}</p></div>)}</div></div>}
        {profile.openQuestions.length > 0 && <div className="result-section"><div className="result-section-title"><span>材料留下的问题</span></div><div className="relation-list">{profile.openQuestions.map((item) => <div key={item.question}><strong>{item.question}</strong><p>{item.context}</p></div>)}</div></div>}
      </div>}

      {profile.uncertainties.length > 0 && (
        <details className="result-uncertainties"><summary>查看分析中的不确定性</summary>{profile.uncertainties.map((item) => <p key={item.issue}><strong>{item.issue}</strong>{item.reason}</p>)}</details>
      )}
    </section>
  );
}

export default function Home() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [analysisStatus, setAnalysisStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [analysisResult, setAnalysisResult] = useState<MaterialAnalysisResponse | null>(null);
  const [analysisError, setAnalysisError] = useState("");
  const [knowledgeStatus, setKnowledgeStatus] = useState<KnowledgeStatus>("idle");
  const [knowledgeGraph, setKnowledgeGraph] = useState<KnowledgeGraph | null>(null);
  const [knowledgeSources, setKnowledgeSources] = useState<KnowledgeSource[]>([]);
  const [personalSourceIds, setPersonalSourceIds] = useState<string[]>([]);
  const [knowledgeError, setKnowledgeError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/knowledge-base/personal-graph", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return null;
        return await response.json() as KnowledgeGraph;
      })
      .then((graph) => {
        if (graph && graph.counts.concepts > 0) {
          setKnowledgeGraph(graph);
          setPersonalSourceIds(graph.source_ids);
          setKnowledgeStatus("done");
        }
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Personal graph restore skipped", error);
        }
      });
    void fetch(`${browserKnowledgeBaseUrl}/api/sources`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return { sources: [] as KnowledgeSource[] };
        return await response.json() as { sources: KnowledgeSource[] };
      })
      .then((result) => setKnowledgeSources(result.sources.filter((source) => source.status === "ready")))
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Knowledge source restore skipped", error);
        }
      });
    return () => controller.abort();
  }, []);

  async function extractMaterial(id: string, file: File) {
    try {
      if (typeof window === "undefined") throw new Error("文件解析只能在浏览器中运行。");
      const { parseDocument } = await import("../lib/document-parser");
      const parsed = await parseDocument(file);
      setMaterials((current) => current.map((material) => (
        material.id === id ? { ...material, status: "ready", parsed, error: undefined } : material
      )));
    } catch (error) {
      setMaterials((current) => current.map((material) => (
        material.id === id
          ? { ...material, status: "error", error: error instanceof Error ? error.message.trim() : "文件解析失败，请重新尝试。" }
          : material
      )));
    }
  }

  function addFiles(files: FileList | File[]) {
    const incoming = Array.from(files).filter((file) => file.size > 0);
    if (!incoming.length) return;

    const nextMaterials: Material[] = incoming.map((file) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${crypto.randomUUID()}`,
      file,
      kind: inferKind(file.name),
      evidenceLevel: "learned",
      note: "",
      status: "parsing",
    }));

    setSelectedMaterialId((current) => current ?? nextMaterials[0]?.id ?? null);

    setMaterials((current) => {
      const existing = new Set(current.map((material) => `${material.file.name}-${material.file.size}-${material.file.lastModified}`));
      return [...current, ...nextMaterials.filter((material) => !existing.has(`${material.file.name}-${material.file.size}-${material.file.lastModified}`))];
    });

    nextMaterials.forEach((material) => void extractMaterial(material.id, material.file));
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) addFiles(event.target.files);
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    addFiles(event.dataTransfer.files);
  }

  function updateMaterial(id: string, patch: Partial<Pick<Material, "kind" | "evidenceLevel" | "note">>) {
    setMaterials((current) => current.map((material) => material.id === id ? { ...material, ...patch } : material));
  }

  function selectMaterial(id: string) {
    const material = materials.find((item) => item.id === id);
    setSelectedMaterialId(id);
    setAnalysisStatus("idle");
    setAnalysisResult(null);
    setAnalysisError("");
    setKnowledgeError("");
    if (material) void loadMaterialKnowledgeGraph(material);
  }

  async function loadMaterialKnowledgeGraph(material: Material) {
    try {
      let sourceId = material.sourceId;
      if (!sourceId) {
        const sourceList = await responseJson<{ sources: KnowledgeSource[] }>(
          await fetch(`${browserKnowledgeBaseUrl}/api/sources`, { cache: "no-store" }),
          "资料来源读取失败。",
        );
        sourceId = sourceList.sources.find((source) => (
          source.status === "ready" && source.filename === material.file.name
        ))?.id;
      }
      if (!sourceId) {
        setKnowledgeGraph(null);
        setKnowledgeStatus("idle");
        return;
      }
      const graph = await responseJson<KnowledgeGraph>(
        await fetch(`/api/knowledge-base/source-graph?sourceId=${encodeURIComponent(sourceId)}`, { cache: "no-store" }),
        "这份资料还没有可显示的知识图谱。",
      );
      setMaterials((current) => current.map((item) => (
        item.id === material.id ? { ...item, sourceId, graphId: graph.id } : item
      )));
      setKnowledgeGraph(graph);
      setPersonalSourceIds(graph.source_ids);
      setKnowledgeStatus("done");
      setKnowledgeError("");
    } catch (error) {
      setKnowledgeGraph(null);
      setKnowledgeStatus("idle");
      setKnowledgeError(error instanceof Error ? error.message : "文档图谱读取失败。");
    }
  }

  async function showPersonalKnowledgeGraph() {
    try {
      const graph = await responseJson<KnowledgeGraph>(
        await fetch("/api/knowledge-base/personal-graph", { cache: "no-store" }),
        "个人总图谱读取失败。",
      );
      setKnowledgeGraph(graph);
      setKnowledgeStatus("done");
      setKnowledgeError("");
    } catch (error) {
      setKnowledgeError(error instanceof Error ? error.message : "个人总图谱读取失败。");
    }
  }

  async function showSourceKnowledgeGraph(sourceId: string) {
    try {
      const graph = await responseJson<KnowledgeGraph>(
        await fetch(`/api/knowledge-base/source-graph?sourceId=${encodeURIComponent(sourceId)}`, { cache: "no-store" }),
        "这份资料还没有可显示的知识图谱。",
      );
      setKnowledgeGraph(graph);
      setKnowledgeStatus("done");
      setKnowledgeError("");
      const matchedMaterial = materials.find((item) => item.sourceId === sourceId);
      if (matchedMaterial) setSelectedMaterialId(matchedMaterial.id);
    } catch (error) {
      setKnowledgeError(error instanceof Error ? error.message : "文档图谱读取失败。");
    }
  }

  function removeMaterial(id: string) {
    setMaterials((current) => {
      const next = current.filter((material) => material.id !== id);
      if (selectedMaterialId === id) {
        setSelectedMaterialId(next[0]?.id ?? null);
        setAnalysisStatus("idle");
        setAnalysisResult(null);
        setKnowledgeStatus("idle");
      }
      return next;
    });
  }

  async function analyzeSelectedMaterial() {
    const material = materials.find((item) => item.id === selectedMaterialId);
    if (!material?.parsed || material.status !== "ready" || analysisStatus === "loading") return;

    setAnalysisStatus("loading");
    setAnalysisError("");
    setAnalysisResult(null);

    try {
      const response = await fetch("/api/analyze/material", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          materialId: material.id,
          fileName: material.file.name,
          documentType: documentTypeByKind[material.kind],
          evidenceLevel: material.evidenceLevel,
          userNote: material.note,
          text: material.parsed.text,
        }),
      });
      const data = (await response.json()) as MaterialAnalysisResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || "资料分析失败，请稍后重试。");
      setAnalysisResult(data);
      setAnalysisStatus("done");
      window.setTimeout(() => document.getElementById("document-result-title")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    } catch (error) {
      setAnalysisStatus("error");
      setAnalysisError(error instanceof Error ? error.message : "资料分析失败，请稍后重试。");
    }
  }

  async function buildSelectedKnowledgeGraph() {
    const material = materials.find((item) => item.id === selectedMaterialId);
    if (!material || !material.file.name.toLowerCase().endsWith(".pdf") || knowledgeStatus === "uploading" || knowledgeStatus === "building") return;

    setKnowledgeStatus("uploading");
    setKnowledgeError("");
    setAnalysisResult(null);

    try {
      const form = new FormData();
      form.set("file", material.file, material.file.name);
      const source = await responseJson<KnowledgeSource>(
        await fetch(`${browserKnowledgeBaseUrl}/api/sources/upload`, { method: "POST", body: form }),
        "PDF 入库失败。",
      );
      if (source.status !== "ready") throw new Error(source.error || "PDF 尚未完成解析。");
      setKnowledgeSources((current) => [source, ...current.filter((item) => item.id !== source.id)]);
      setMaterials((current) => current.map((item) => (
        item.id === material.id ? { ...item, sourceId: source.id } : item
      )));

      setKnowledgeStatus("building");
      const build = await responseJson<KnowledgeBuildJob>(
        await fetch("/api/knowledge-base/build", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source_ids: [source.id], mode: "incremental" }),
        }),
        "知识图谱任务创建失败。",
      );
      const jobId = build.job_id || build.id;
      if (!jobId) throw new Error("知识图谱任务没有返回 job_id。");

      let completed: KnowledgeBuildJob | null = null;
      for (let attempt = 0; attempt < 300; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        const job = await responseJson<KnowledgeBuildJob>(
          await fetch(`/api/knowledge-base/job?id=${encodeURIComponent(jobId)}`, { cache: "no-store" }),
          "知识图谱状态读取失败。",
        );
        if (job.status === "failed") throw new Error(job.error || "知识图谱构建失败。");
        if (job.status === "completed") {
          completed = job;
          break;
        }
      }
      if (!completed) throw new Error("知识图谱构建超过 10 分钟，请稍后重试。");

      const documentGraph = await responseJson<KnowledgeGraph>(
        await fetch(`/api/knowledge-base/graph?id=${encodeURIComponent(build.graph_id)}`, { cache: "no-store" }),
        "文档知识图谱读取失败。",
      );
      setMaterials((current) => current.map((item) => (
        item.id === material.id ? { ...item, sourceId: source.id, graphId: documentGraph.id } : item
      )));
      setPersonalSourceIds((current) => current.includes(source.id) ? current : [...current, source.id]);
      setKnowledgeGraph(documentGraph);
      setKnowledgeStatus("done");
      window.setTimeout(() => document.getElementById("knowledge-graph-title")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    } catch (error) {
      setKnowledgeStatus("error");
      setKnowledgeError(error instanceof Error ? error.message : "知识库构建失败，请稍后重试。");
    }
  }

  const annotatedCount = materials.filter((material) => material.note.trim()).length;
  const readyCount = materials.filter((material) => material.status === "ready").length;
  const selectedMaterial = materials.find((material) => material.id === selectedMaterialId);
  const isReadyToBuild = selectedMaterial?.status === "ready" && Boolean(selectedMaterial.parsed);
  const selectedIsPdf = selectedMaterial?.file.name.toLowerCase().endsWith(".pdf") ?? false;
  const isBuilding = knowledgeStatus === "uploading" || knowledgeStatus === "building" || analysisStatus === "loading";

  return (
    <main className="knowledge-shell">
      <nav className="topbar knowledge-topbar" aria-label="主导航">
        <Link className="brand" href="/" aria-label="MindTrace 首页">
          <span className="brand-mark" aria-hidden="true"><span /><span /></span><span>MindTrace</span>
        </Link>
        <div className="nav-actions"><span className="status-pill"><i aria-hidden="true" />知识整理</span><button className="round-button" type="button" aria-label="帮助">?</button></div>
      </nav>

      <section className="knowledge-page">
        <header className="knowledge-heading">
          <span className="eyebrow">YOUR LEARNING TRACE</span>
          <h1>把你学过的内容<br />放进来<span className="headline-dot" aria-hidden="true" /></h1>
          <p>论文、课件、作业和项目，会慢慢拼出你的知识脉络。<br />先告诉我每份资料对你意味着什么。</p>
        </header>

        <div className="knowledge-grid">
          <section className="material-workspace" aria-label="资料上传与批注">
            <div className={`drop-zone ${isDragging ? "is-dragging" : ""}`} onDragEnter={(event) => { event.preventDefault(); setIsDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (event.currentTarget === event.target) setIsDragging(false); }} onDrop={handleDrop}>
              <div className="upload-symbol" aria-hidden="true"><span>↑</span></div>
              <div><strong>拖拽你的学习资料到这里</strong><p>文件只在浏览器中解析。支持 PDF、PPTX、DOCX、MD、TXT，单份不超过 30 MB。</p></div>
              <button type="button" onClick={() => fileInputRef.current?.click()}>选择文件</button>
              <input ref={fileInputRef} className="visually-hidden" type="file" multiple accept=".pdf,.pptx,.docx,.md,.txt" onChange={handleFileInput} />
            </div>

            <div className="material-list-heading">
              <div><span>已加入的资料</span><strong>{materials.length ? `${readyCount}/${materials.length} 份已解析 · ${annotatedCount} 份已批注` : "还没有资料"}</strong></div>
              {materials.length > 0 && <button type="button" onClick={() => fileInputRef.current?.click()}>+ 继续添加</button>}
            </div>

            {materials.length === 0 ? (
              <div className="empty-materials"><span aria-hidden="true">✦</span><p>从一份最能代表你的资料开始。</p></div>
            ) : (
              <div className="material-list">
                {materials.map((material) => {
                  const extension = material.file.name.split(".").pop()?.toUpperCase() ?? "FILE";
                  return (
                    <article className={`material-card parse-${material.status} ${selectedMaterialId === material.id ? "is-selected" : ""}`} key={material.id}>
                      <div className="material-file-row">
                        <FileGlyph extension={extension} />
                        <div className="material-file-name"><strong title={material.file.name}>{material.file.name}</strong><span>{extension} · {formatSize(material.file.size)}</span></div>
                        <button className={`select-material ${selectedMaterialId === material.id ? "active" : ""}`} type="button" onClick={() => selectMaterial(material.id)}>{selectedMaterialId === material.id ? "当前分析" : "选择分析"}</button>
                        <button className="remove-file" type="button" onClick={() => removeMaterial(material.id)} aria-label={`移除 ${material.file.name}`}>×</button>
                      </div>
                      <ParseResult material={material} />
                      <div className="material-meta-row">
                        <label><span>资料类型</span><select value={material.kind} onChange={(event) => updateMaterial(material.id, { kind: event.target.value as MaterialKind })}>{materialKinds.map((kind) => <option value={kind} key={kind}>{kind}</option>)}</select></label>
                        <label><span>资料来源</span><select value={material.evidenceLevel} onChange={(event) => updateMaterial(material.id, { evidenceLevel: event.target.value as EvidenceLevel })}>{evidenceLevels.map((level) => <option value={level.value} key={level.value}>{level.label}</option>)}</select></label>
                        <label className="note-field"><span>我的补充说明</span><input value={material.note} onChange={(event) => updateMaterial(material.id, { note: event.target.value })} placeholder="例如：重点整理索引结构与查询成本" /></label>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <aside className="portrait-preview">
            <span className="preview-kicker">KNOWLEDGE NOTES</span><h2>把资料还原成真正可复习的知识。</h2><p>不只提取主题：它会整理定义、本质、机制、公式、对比和适用边界。</p>
            <div className="portrait-steps"><div><i>01</i><span><strong>提取知识</strong><small>定义、原理、公式与结论</small></span></div><div><i>02</i><span><strong>还原结构</strong><small>保留步骤、因果与对比关系</small></span></div><div><i>03</i><span><strong>连接主题</strong><small>形成可以持续积累的知识脉络</small></span></div></div>
            {selectedMaterial && <p className="selected-material-name">当前：{selectedMaterial.file.name}</p>}
            <button className="build-portrait" type="button" disabled={!isReadyToBuild || isBuilding} onClick={() => void (selectedIsPdf ? buildSelectedKnowledgeGraph() : analyzeSelectedMaterial())}>{selectedIsPdf && knowledgeStatus === "uploading" ? "正在解析并写入知识库" : selectedIsPdf && knowledgeStatus === "building" ? "Qwen 正在构建知识图谱" : selectedIsPdf && knowledgeStatus === "done" ? "重新构建这份知识图谱" : analysisStatus === "loading" ? "正在提取并整理知识" : analysisStatus === "done" ? "重新分析这份资料" : selectedIsPdf ? "构建这份资料的知识图谱" : "生成这份资料的知识整理"}<span aria-hidden="true">↗</span></button>
            {analysisStatus === "error" && <p className="analysis-error" role="alert">{analysisError}</p>}
            {knowledgeStatus === "error" && <p className="analysis-error" role="alert">{knowledgeError}</p>}
            <small className="privacy-note">{selectedIsPdf ? "PDF 会写入本地知识库；只有结构化文本交给 Qwen 提取概念与关系，不会开启联网搜索。" : "点击后，仅将程序选出的必要文本片段交给 Qwen 整理，不会开启联网搜索。"}</small>
          </aside>
        </div>

        {(knowledgeStatus === "uploading" || knowledgeStatus === "building") && (
          <section className="knowledge-build-progress" aria-live="polite">
            <span className="build-orbit" aria-hidden="true"><i /><i />✦</span>
            <div><small>KNOWLEDGE BASE PIPELINE</small><h2>{knowledgeStatus === "uploading" ? "正在保留原文结构和页码…" : "正在把原文整理成概念与关系…"}</h2><p>{knowledgeStatus === "uploading" ? "Docling 正在解析 PDF、切分全文并记录每段的页面坐标。" : "Qwen 与 Docling-Graph 正在抽取知识图谱，并逐条绑定原文依据。"}</p></div>
            <ol><li className="complete">上传 PDF</li><li className={knowledgeStatus === "building" ? "complete" : "active"}>解析与入库</li><li className={knowledgeStatus === "building" ? "active" : ""}>构建图谱</li></ol>
          </section>
        )}

        {knowledgeGraph && (
          <KnowledgeGraphResult
            key={`${knowledgeGraph.id}-${String(knowledgeGraph.metadata.revision || 0)}`}
            graph={knowledgeGraph}
            scopeLabel={knowledgeGraph.id === "personal_default"
              ? "全部文档"
              : knowledgeSources.find((source) => source.id === knowledgeGraph.source_ids[0])?.filename || selectedMaterial?.file.name}
            sourceOptions={knowledgeSources
              .filter((source) => personalSourceIds.includes(source.id))
              .map((source) => ({ id: source.id, label: source.filename }))}
            selectedSourceId={knowledgeGraph.id === "personal_default" ? "" : knowledgeGraph.source_ids[0] || ""}
            onSelectSource={(sourceId) => void (sourceId ? showSourceKnowledgeGraph(sourceId) : showPersonalKnowledgeGraph())}
          />
        )}
        {analysisResult && <DocumentProfileResult result={analysisResult} />}
      </section>
    </main>
  );
}
