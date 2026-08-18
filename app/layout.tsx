import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MindTrace｜从学习资料看见自己的知识脉络",
  description: "上传读过、写过和做过的资料，生成个人知识画像。",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
