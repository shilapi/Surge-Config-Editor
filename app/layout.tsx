import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Surge Studio · Config Workspace",
  description: "A local-first bilingual Surge profile editor for mainland network optimization.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
