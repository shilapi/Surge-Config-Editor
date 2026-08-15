import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "surge-studio.pages.dev";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "https";
  const siteUrl = new URL(`${protocol}://${host}`);
  const title = "Surge Studio · Config Workspace";
  const description = "A local-first bilingual Surge profile editor for mainland network optimization.";
  return {
    metadataBase: siteUrl,
    title,
    description,
    openGraph: { title, description, type: "website", images: [{ url: new URL("/og.png", siteUrl).toString(), width: 1731, height: 909, alt: title }] },
    twitter: { card: "summary_large_image", title, description, images: [new URL("/og.png", siteUrl).toString()] },
    icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
