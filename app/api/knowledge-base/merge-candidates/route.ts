import { proxyKnowledgeBase, requiredQueryId } from "../../../../lib/knowledge-base-proxy";

export async function GET(request: Request) {
  const status = new URL(request.url).searchParams.get("status")?.trim();
  const suffix = status ? `?status=${encodeURIComponent(status)}` : "";
  return proxyKnowledgeBase(`/api/personal-graphs/default/merge-candidates${suffix}`);
}

export async function POST(request: Request) {
  const id = requiredQueryId(request, "id");
  if (id instanceof Response) return id;
  return proxyKnowledgeBase(`/api/merge-candidates/${encodeURIComponent(id)}/decision`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: await request.text(),
  });
}
