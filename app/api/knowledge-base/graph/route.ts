import { proxyKnowledgeBase, requiredQueryId } from "../../../../lib/knowledge-base-proxy";

export async function GET(request: Request) {
  const id = requiredQueryId(request, "id");
  if (id instanceof Response) return id;
  return proxyKnowledgeBase(`/api/graphs/${encodeURIComponent(id)}`);
}
