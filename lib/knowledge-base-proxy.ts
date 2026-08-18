const DEFAULT_KNOWLEDGE_BASE_URL = "http://127.0.0.1:8000";

function upstreamUrl(path: string): string {
  const base = (process.env.MINDTRACE_KB_URL || DEFAULT_KNOWLEDGE_BASE_URL).replace(/\/$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function proxyKnowledgeBase(path: string, init?: RequestInit): Promise<Response> {
  try {
    const upstream = await fetch(upstreamUrl(path), {
      ...init,
      cache: "no-store",
    });
    const headers = new Headers();
    for (const name of ["content-type", "content-disposition", "content-length"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch (error) {
    console.error("MindTrace knowledge-base proxy error", { path, error });
    return Response.json(
      { error: "知识库服务尚未启动，请先运行本地 knowledge-base sidecar。" },
      { status: 503 },
    );
  }
}

export function requiredQueryId(request: Request, name: string): string | Response {
  const value = new URL(request.url).searchParams.get(name)?.trim();
  if (!value) return Response.json({ error: `缺少 ${name}。` }, { status: 400 });
  return value;
}
