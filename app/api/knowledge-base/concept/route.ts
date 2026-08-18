import { proxyKnowledgeBase, requiredQueryId } from "../../../../lib/knowledge-base-proxy";

export async function GET(request: Request) {
  const id = requiredQueryId(request, "id");
  if (id instanceof Response) return id;
  const graphId = new URL(request.url).searchParams.get("graphId")?.trim();
  const query = graphId ? `?graph_id=${encodeURIComponent(graphId)}` : "";
  return proxyKnowledgeBase(`/api/concepts/${encodeURIComponent(id)}${query}`);
}
