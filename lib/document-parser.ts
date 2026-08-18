export type ParsedDocument = {
  text: string;
  characterCount: number;
  preview: string;
};

const MAX_FILE_SIZE = 30 * 1024 * 1024;

function cleanText(text: string) {
  return text
    .replace(/\r/g, "")
    .replace(/[\t ]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function toResult(text: string): ParsedDocument {
  const cleaned = cleanText(text);
  if (!cleaned) throw new Error("没有提取到可读文字，文件可能是扫描件或纯图片。");
  return {
    text: cleaned,
    characterCount: cleaned.replace(/\s/g, "").length,
    preview: cleaned.slice(0, 180),
  };
}

async function parsePdf(file: File) {
  const pdfjs = await import("pdfjs-dist");
  const assetBaseUrl = new URL("/pdfjs/", window.location.href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdf.worker.min.mjs",
    assetBaseUrl,
  ).toString();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: new URL("cmaps/", assetBaseUrl).toString(),
    cMapPacked: true,
    standardFontDataUrl: new URL("standard_fonts/", assetBaseUrl).toString(),
    useSystemFonts: true,
  });
  const pdf = await task.promise;
  const pages: string[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
    }
  } finally {
    await task.destroy();
  }

  return pages.join("\n\n");
}

async function parseDocx(file: File) {
  const { default: mammoth } = await import("mammoth");
  const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return result.value;
}

function slideNumber(path: string) {
  return Number(path.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
}

async function parsePptx(file: File) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slidePaths = Object.keys(zip.files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((a, b) => slideNumber(a) - slideNumber(b));

  const slides = await Promise.all(slidePaths.map(async (path, index) => {
    const xml = await zip.file(path)?.async("string");
    if (!xml) return "";
    const documentXml = new DOMParser().parseFromString(xml, "application/xml");
    const textNodes = Array.from(documentXml.getElementsByTagNameNS("*", "t"));
    const text = textNodes.map((node) => node.textContent ?? "").join(" ");
    return text.trim() ? `第 ${index + 1} 页\n${text}` : "";
  }));

  return slides.filter(Boolean).join("\n\n");
}

export async function parseDocument(file: File): Promise<ParsedDocument> {
  if (typeof window === "undefined") throw new Error("文件解析只能在浏览器中运行。");
  if (file.size > MAX_FILE_SIZE) throw new Error("文件超过 30 MB，请先压缩或拆分。");
  const extension = file.name.split(".").pop()?.toLowerCase();

  let text = "";
  if (extension === "pdf") text = await parsePdf(file);
  else if (extension === "docx") text = await parseDocx(file);
  else if (extension === "pptx") text = await parsePptx(file);
  else if (extension === "md" || extension === "txt") text = await file.text();
  else throw new Error("暂不支持这种文件格式。");

  return toResult(text);
}
