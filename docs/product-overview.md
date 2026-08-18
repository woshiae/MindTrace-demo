# MindTrace 产品介绍

> 产品愿景：MindTrace 将分散学习资料转化为可追溯、可修订、持续演化的个人知识图谱，并在此基础上提供研究、知识连接与学习建议。
>
> 当前 MVP：已完成 PDF 全文解析、不可变文档图谱、跨文档个人图谱增量融合、Concept / Relation / Mention、来源回溯、Merge Candidate、Revision 和 Web 图谱交互。智能学习推荐属于后续规划。

## 相关产品能力调研

调研时间：2026-08-18。以下能力基于各产品官方公开资料整理，部分功能受套餐、平台与地区限制。

| 维度 | Heptabase | Mem | NotebookLM |
| --- | --- | --- | --- |
| 产品定位 | 面向学习者和研究者的视觉知识管理工具 | AI-native 个人笔记与工作记忆系统 | 基于用户来源的 AI 研究与学习助手 |
| 核心知识对象 | Card、Whiteboard、Tag、Journal、Highlight | Note、Collection、Attachment、Transcript | Notebook、Source、Note、Studio Artifact |
| 主要输入 | Markdown；Notion、Obsidian、Roam、Logseq 导出；PDF、图片、音视频及转录；Zotero、Readwise | MD、TXT 批量导入；PDF、图片；网页剪藏；YouTube；语音和会议转录 | PDF、DOCX、PPTX、MD、TXT、CSV、EPUB、图片、音频、网页、YouTube 字幕、Google Docs/Slides/Sheets |
| AI 可理解范围 | 卡片、白板结构、PDF 页面、图片、音视频转录、Journal、Highlight | 笔记、PDF、图片、网页剪藏、会议转录 | 用户选择的来源，以及搜索或 Deep Research 导入的来源 |
| AI / Agent 能力 | 搜索和读取卡片、总结资料、编辑卡片、操作 Tag 属性、读取白板、检索 PDF、写入 Journal | 跨笔记检索、总结、关联、创建和编辑笔记、生成计划和清单、自动组织 Collection | 来源约束问答、引用回溯、来源发现、Deep Research、生成报告、Mind Map、音视频概览、测验、幻灯片等 |
| 外部 Agent 接入 | 支持 MCP 和本地 CLI，可供 ChatGPT、Claude、Codex 等读写 | 提供 API 和 Zapier；当前官方文档未显示通用 MCP Server | 主要是内置 Gemini/NotebookLM 能力；当前不是面向外部 Agent 的通用知识库 MCP |
| 写回能力 | 强：新建和编辑 Card、Journal、Tag 属性，部分白板操作 | 强：创建、更新和组织 Note/Collection | 中等：保存 Note、研究来源和生成制品，不直接编辑原始来源 |
| 主要优势 | 视觉组织、用户主动建构、知识库可由 Agent 读写 | 低摩擦记录、自动召回、AI 操作笔记 | 格式覆盖广、引用问答成熟、研究和内容生成能力强 |
| 与 MindTrace 的差异 | 以卡片和白板为中心，知识结构主要由用户组织 | 以笔记为中心，没有显式 Concept / Relation / Mention 模型 | 以 Notebook 和来源为边界，知识主要沉淀为回答和生成制品 |

资料来源：

- [Heptabase 笔记导入](https://support.heptabase.com/en/articles/10447948-how-to-import-my-notes-from-other-softwares-into-heptabase)
- [Heptabase MCP](https://support.heptabase.com/en/articles/12679581-how-to-use-heptabase-mcp)
- [Heptabase CLI](https://support.heptabase.com/en/articles/14715462-how-to-use-heptabase-cli)
- [Mem 导入格式](https://help.mem.ai/features/imports)
- [Mem PDF 与图片理解](https://help.mem.ai/features/pdf-and-image-understanding)
- [Mem Chat](https://help.mem.ai/features/chat)
- [NotebookLM 来源类型](https://support.google.com/notebooklm/answer/16215270?co=GENIE.Platform%3DDesktop&hl=en)
- [NotebookLM Chat](https://support.google.com/notebooklm/answer/16179559?hl=en)

## MindTrace 的差异化定位

现有产品大多以文档、笔记或卡片为基本单位，帮助用户检索、总结和生成内容。MindTrace 进一步将不同资料中的概念、机制和关系沉淀为持续演化的个人知识图谱，并通过 Mention 保留每项知识的原文证据。

未来的智能学习能力不只回答问题，还会基于用户的知识结构发现跨资料连接、冲突和知识缺口，提出带依据的学习建议和资料推荐，并在用户确认后更新长期记忆。

MindTrace 的核心差异可以概括为：

- 从文件级检索走向概念级长期记忆；
- 从一次性生成走向跨文档增量演化；
- 从模型回答走向可回溯的原文证据；
- 从自动写入走向用户确认后的可审计更新；
- 从资料问答走向围绕学习目标的知识连接与缺口分析。

## 系统架构

![MindTrace 系统架构](./images/architecture.svg)

MindTrace 将 Web 交互、知识库 Sidecar、模型与开源能力、本地持久化解耦。当前 MVP 已完成来源处理与个人知识图谱长期记忆层；后续智能学习推荐将复用现有图谱与检索服务。

## 用户流程

![MindTrace 用户流程](./images/user-flow.svg)

产品以“资料摄取—知识沉淀—证据探索—目标分析—学习建议—用户确认—持续反馈”为目标闭环。当前 MVP 已完成知识沉淀与证据探索，其余部分为后续规划。
