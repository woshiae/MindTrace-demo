import { proxyKnowledgeBase } from "../../../../lib/knowledge-base-proxy";

export async function GET() {
  return proxyKnowledgeBase("/api/personal-graphs/default");
}
