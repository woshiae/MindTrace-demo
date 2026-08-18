import assert from "node:assert/strict";
import test from "node:test";

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${pathname}`, {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the MindTrace upload shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="zh-CN">/);
  assert.match(html, /<title>MindTrace｜从学习资料看见自己的知识脉络<\/title>/);
  assert.match(html, /拖拽你的学习资料到这里/);
  assert.match(html, /支持 PDF、PPTX、DOCX、MD、TXT/);
  assert.match(html, /生成这份资料的知识整理/);
  assert.doesNotMatch(html, /PriceLens|Building your site|Your site is taking shape/);
});

test("keeps analysis disabled until browser parsing finishes", async () => {
  const response = await render();
  const html = await response.text();
  assert.match(html, /<button class="build-portrait" type="button" disabled="">/);
  assert.match(html, /文件只在浏览器中解析/);
  assert.match(html, /仅将程序选出的必要文本片段交给 Qwen 整理/);
});
