import { proxyKnowledgeBase } from "../../../../lib/knowledge-base-proxy";

export async function POST(request: Request) {
  const incoming = await request.formData();
  const file = incoming.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "请选择 PDF 文件。" }, { status: 400 });
  }
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json({ error: "知识库当前只支持 PDF。" }, { status: 400 });
  }
  const body = new FormData();
  body.set("file", file, file.name);
  return proxyKnowledgeBase("/api/sources/upload", { method: "POST", body });
}
