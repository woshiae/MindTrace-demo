import { proxyKnowledgeBase, requiredQueryId } from "../../../../lib/knowledge-base-proxy";

export async function GET(request: Request) {
  const sourceId = requiredQueryId(request, "sourceId");
  if (sourceId instanceof Response) return sourceId;
  return proxyKnowledgeBase(`/api/sources/${encodeURIComponent(sourceId)}/content`);
}
