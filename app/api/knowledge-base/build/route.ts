import { proxyKnowledgeBase } from "../../../../lib/knowledge-base-proxy";

export async function POST(request: Request) {
  return proxyKnowledgeBase("/api/graphs/build", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: await request.text(),
  });
}
