"use client";

import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";

type Language = "zh" | "en";
type LineKind = "entry" | "comment" | "blank" | "raw";
type ConfigLine = { kind: LineKind; raw: string; key?: string; value?: string };
type ConfigSection = { name: string; lines: ConfigLine[] };
type ConfigDocument = { sections: ConfigSection[]; sourceName: string };

const DEFAULT_CONFIG = `[General]
test-timeout = 3
loglevel = notify
ipv6 = true
ipv6-vif = auto
dns-server = 223.5.5.5, 119.29.29.29
encrypted-dns-server = https://dns.alidns.com/dns-query, https://doh.pub/dns-query
skip-proxy = 127.0.0.0/8, 192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12, localhost, *.local
internet-test-url = http://connectivitycheck.platform.hicloud.com/generate_204
proxy-test-url = http://cp.cloudflare.com/generate_204
show-error-page-for-reject = true
wifi-assist = true
allow-wifi-access = true

[Proxy]
DIRECT = direct
REJECT = reject
US Premium = https, example.com, 443, sni=example.com, skip-cert-verify=false
HK Relay = anytls, example.com, 443, password=change-me, sni=example.com

[Proxy Group]
Endpoint = select, DIRECT, "US Premium", "HK Relay", REJECT, no-alert=0
Mainland Optimized = select, DIRECT, Endpoint, no-alert=0
Auto = url-test, "US Premium", "HK Relay", url=http://cp.cloudflare.com/generate_204, interval=600

[Rule]
RULE-SET,https://ruleset.skk.moe/List/non_ip/domestic.conf,DIRECT,extended-matching
RULE-SET,https://ruleset.skk.moe/List/non_ip/global.conf,Endpoint,extended-matching
GEOIP,CN,DIRECT
DOMAIN-SUFFIX,example.cn,DIRECT
FINAL,Endpoint,dns-failed

[MITM]
h2 = true
skip-server-cert-verify = false
`;

const SECTION_META: Record<string, { label: string; labelEn: string; icon: string; description: string; descriptionEn: string }> = {
  General: { label: "通用设置", labelEn: "General", icon: "◌", description: "网络、DNS 与本机连接行为", descriptionEn: "Network, DNS and local connectivity behavior" },
  Proxy: { label: "代理节点", labelEn: "Proxies", icon: "⌁", description: "管理出站代理与协议参数", descriptionEn: "Manage outbound proxies and protocol parameters" },
  "Proxy Group": { label: "策略组", labelEn: "Proxy groups", icon: "◇", description: "为不同流量选择或自动测试策略", descriptionEn: "Choose or test policies for different traffic" },
  Rule: { label: "分流规则", labelEn: "Rules", icon: "≡", description: "按域名、IP 与 GEOIP 决定流量路径", descriptionEn: "Route traffic by domain, IP and GEOIP" },
  MITM: { label: "HTTPS 解密", labelEn: "MITM", icon: "▣", description: "按需管理证书与 HTTPS 解密选项", descriptionEn: "Manage certificates and HTTPS decryption when needed" },
  "SSID Setting": { label: "网络环境", labelEn: "SSID settings", icon: "⌁", description: "为特定 Wi-Fi 配置覆盖项", descriptionEn: "Overrides for specific Wi-Fi networks" },
};

const TOGGLE_FIELDS = new Set(["ipv6", "show-error-page-for-reject", "wifi-assist", "allow-wifi-access", "h2", "skip-server-cert-verify"]);
const SELECT_FIELDS: Record<string, string[]> = { loglevel: ["verbose", "notify", "warning", "error"], "ipv6-vif": ["auto", "always", "never"], "udp-policy-not-supported-behaviour": ["DIRECT", "REJECT", "fallback"] };

function parseConfig(text: string, sourceName = "surge-baseline.conf"): ConfigDocument {
  const sections: ConfigSection[] = [];
  let active: ConfigSection = { name: "General", lines: [] };
  sections.push(active);
  text.replace(/\r\n?/g, "\n").split("\n").forEach((rawLine) => {
    const sectionMatch = rawLine.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sectionMatch) {
      if (sections.length === 1 && active.name === "General" && active.lines.length === 0) active.name = sectionMatch[1].trim();
      else { active = { name: sectionMatch[1].trim(), lines: [] }; sections.push(active); }
      return;
    }
    if (rawLine.trim() === "") { active.lines.push({ kind: "blank", raw: rawLine }); return; }
    if (/^\s*[#;]/.test(rawLine)) { active.lines.push({ kind: "comment", raw: rawLine }); return; }
    const entryMatch = rawLine.match(/^\s*([^=]+?)\s*=\s*(.*)$/);
    if (entryMatch) { active.lines.push({ kind: "entry", raw: rawLine, key: entryMatch[1].trim(), value: entryMatch[2].trim() }); return; }
    active.lines.push({ kind: "raw", raw: rawLine });
  });
  return { sections, sourceName };
}

function serializeConfig(config: ConfigDocument) {
  return config.sections.map((section) => {
    const lines = section.lines.map((line) => line.kind === "entry" ? `${line.key} = ${line.value ?? ""}` : line.raw);
    return `[${section.name}]\n${lines.join("\n")}`.trimEnd();
  }).join("\n\n") + "\n";
}

function lineCount(section: ConfigSection) { return section.lines.filter((line) => line.kind === "entry" || line.kind === "raw").length; }
function parseBoolean(value?: string) { return value?.toLowerCase() === "true"; }
function sectionLabel(name: string, language: Language) { const meta = SECTION_META[name]; return meta ? (language === "zh" ? meta.label : meta.labelEn) : name; }
function fieldLabel(key: string, language: Language) {
  const labels: Record<string, [string, string]> = {
    "test-timeout": ["测速超时", "Test timeout"], loglevel: ["日志级别", "Log level"], ipv6: ["启用 IPv6", "Enable IPv6"], "ipv6-vif": ["IPv6 虚拟接口", "IPv6 virtual interface"],
    "dns-server": ["DNS 服务器", "DNS servers"], "encrypted-dns-server": ["加密 DNS", "Encrypted DNS"], "skip-proxy": ["直连地址", "Skip proxy"],
    "internet-test-url": ["网络连通性检测", "Internet test URL"], "proxy-test-url": ["代理测速地址", "Proxy test URL"], "show-error-page-for-reject": ["拒绝请求显示错误页", "Show error page for reject"],
    "wifi-assist": ["Wi-Fi Assist", "Wi-Fi Assist"], "allow-wifi-access": ["允许 Wi-Fi 访问", "Allow Wi-Fi access"], h2: ["HTTP/2", "HTTP/2"], "skip-server-cert-verify": ["跳过证书验证", "Skip certificate verification"],
  };
  const result = labels[key]; return result ? (language === "zh" ? result[0] : result[1]) : key;
}
function Icon({ children }: { children: string }) { return <span className="icon-mark" aria-hidden="true">{children}</span>; }

export default function Home() {
  const [language, setLanguage] = useState<Language>("zh");
  const [config, setConfig] = useState<ConfigDocument>(() => parseConfig(DEFAULT_CONFIG));
  const [activeSection, setActiveSection] = useState("General");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => { window.document.documentElement.lang = language === "zh" ? "zh-CN" : "en"; }, [language]);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(""), 3000); return () => window.clearTimeout(timer); }, [notice]);
  const text = (zh: string, en: string) => language === "zh" ? zh : en;
  const visibleSections = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return config.sections.filter((section) => !normalized || section.name.toLowerCase().includes(normalized) || section.lines.some((line) => `${line.key ?? ""} ${line.value ?? ""} ${line.raw}`.toLowerCase().includes(normalized)));
  }, [config, query]);
  const currentSection = config.sections.find((section) => section.name === activeSection) ?? config.sections[0];

  function updateLine(sectionName: string, lineIndex: number, patch: Partial<ConfigLine>) {
    setConfig((current) => ({ ...current, sections: current.sections.map((section) => section.name !== sectionName ? section : ({ ...section, lines: section.lines.map((line, index) => index === lineIndex ? { ...line, ...patch } : line) })) }));
  }
  function addOption(sectionName: string) {
    setConfig((current) => ({ ...current, sections: current.sections.map((section) => section.name !== sectionName ? section : ({ ...section, lines: [...section.lines, { kind: "entry", raw: "", key: "new-option", value: "" }] })) }));
    setNotice(text("已添加一个可编辑选项", "An editable option was added"));
  }
  function createSection() {
    const name = window.prompt(text("输入新的 Surge 区块名称", "Enter a new Surge section name"));
    if (!name?.trim() || config.sections.some((section) => section.name === name.trim())) return;
    const nextName = name.trim();
    setConfig((current) => ({ ...current, sections: [...current.sections, { name: nextName, lines: [{ kind: "comment", raw: "# Added by Surge Studio" }] }] }));
    setActiveSection(nextName);
  }
  function applyMainlandBaseline() {
    const baseline = parseConfig(DEFAULT_CONFIG);
    setConfig((current) => ({ ...current, sections: current.sections.map((section) => {
      if (section.name !== "General") return section;
      const base = baseline.sections.find((item) => item.name === "General");
      if (!base) return section;
      const keep = new Map(section.lines.filter((line) => line.kind === "entry" && line.key).map((line) => [line.key!, line]));
      return { ...section, lines: base.lines.map((line) => line.kind === "entry" && line.key ? keep.get(line.key) ?? line : line) };
    }) }));
    setNotice(text("大陆优化基线已应用，现有通用字段已尽量保留", "Mainland baseline applied; existing general fields were kept where possible"));
  }
  function loadBase() { setConfig(parseConfig(DEFAULT_CONFIG)); setActiveSection("General"); setNotice(text("已载入安全的基础配置，不含个人节点凭据", "Safe starter config loaded without personal credentials")); }
  function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return;
    file.text().then((contents) => { const parsed = parseConfig(contents, file.name); setConfig(parsed); setActiveSection(parsed.sections[0]?.name ?? "General"); setNotice(text(`已解析 ${file.name}，内容只在本机浏览器处理`, `${file.name} parsed locally in your browser`)); }); event.target.value = "";
  }
  function exportConfig() {
    const blob = new Blob([serializeConfig(config)], { type: "text/plain;charset=utf-8" }); const url = URL.createObjectURL(blob); const anchor = window.document.createElement("a");
    anchor.href = url; anchor.download = config.sourceName.replace(/\.[^.]+$/, "") + "-edited.conf"; anchor.click(); URL.revokeObjectURL(url); setNotice(text("配置已导出", "Configuration exported"));
  }
  function copyConfig() { navigator.clipboard?.writeText(serializeConfig(config)); setNotice(text("配置文本已复制", "Configuration copied")); }

  function renderEditor(section: ConfigSection) {
    const meta = SECTION_META[section.name];
    const editableLines = section.lines.map((line, index) => ({ line, index })).filter(({ line }) => line.kind === "entry" || line.kind === "raw");
    return <section className="editor-layout"><div className="editor-main"><div className="editor-title-row"><div className="editor-heading"><div className="section-icon-large">{meta?.icon ?? "□"}</div><div><p className="section-overline">{section.name.toUpperCase()}</p><h1>{sectionLabel(section.name, language)}</h1></div></div><span className="item-count">{editableLines.length} {text("项", "items")}</span></div><p className="editor-description">{language === "zh" ? (meta?.description ?? "编辑此区块并保留未识别的 Surge 语法。") : (meta?.descriptionEn ?? "Edit this section while keeping unrecognized Surge syntax intact.")}</p>{section.name === "Rule" && <div className="callout"><span className="callout-mark">↳</span><span>{text("规则按原始语法保留，可以直接编辑整行。", "Rules stay in their original syntax; edit each full line directly.")}</span></div>}{section.name === "MITM" && <div className="warning-callout"><span className="callout-mark">!</span><span>{text("MITM 涉及证书与 HTTPS 解密，只在明确需要时启用。", "MITM involves certificates and HTTPS decryption; enable it only when needed.")}</span></div>}<div className="field-list">{editableLines.length === 0 && <div className="empty-state"><div className="empty-symbol">∅</div><h3>{text("这个区块还没有可编辑项", "No editable items yet")}</h3></div>}{editableLines.map(({ line, index }) => { const label = line.kind === "entry" ? (line.key ?? "option") : text("原始规则行", "Raw line"); const fieldKey = line.key ?? "raw"; const value = line.kind === "entry" ? line.value ?? "" : line.raw; const isLong = value.length > 72 || ["dns-server", "encrypted-dns-server", "skip-proxy", "policy-path"].includes(fieldKey); return <div className={`field-row ${line.kind === "raw" ? "raw-row" : ""}`} key={`${section.name}-${index}`}><div className="field-label"><span>{fieldLabel(label, language)}</span><small>{line.kind === "entry" ? fieldKey : text("整行编辑", "Full line")}</small></div><div className="field-control">{line.kind === "entry" && TOGGLE_FIELDS.has(fieldKey) ? <button className={`toggle ${parseBoolean(value) ? "on" : ""}`} onClick={() => updateLine(section.name, index, { value: parseBoolean(value) ? "false" : "true" })} aria-label={`${label}: ${value}`}><span /></button> : line.kind === "entry" && SELECT_FIELDS[fieldKey] ? <select value={value} onChange={(event) => updateLine(section.name, index, { value: event.target.value })} aria-label={label}>{SELECT_FIELDS[fieldKey].map((option) => <option key={option} value={option}>{option}</option>)}</select> : isLong ? <textarea value={value} onChange={(event) => updateLine(section.name, index, line.kind === "raw" ? { raw: event.target.value } : { value: event.target.value })} rows={2} aria-label={label} /> : <input value={value} onChange={(event) => updateLine(section.name, index, line.kind === "raw" ? { raw: event.target.value } : { value: event.target.value })} aria-label={label} />}</div></div>; })}</div><button className="add-option" onClick={() => addOption(section.name)}>＋ {text("添加选项", "Add option")}</button></div><aside className="editor-side"><div className="side-card raw-preview-card"><div className="side-card-title"><span>{text("原始区块", "Raw section")}</span><span className="live-dot" /></div><pre>{serializeConfig({ sections: [section], sourceName: "" })}</pre><button className="small-action" onClick={copyConfig}>{text("复制完整配置", "Copy full config")} ↗</button></div><div className="side-card side-tip"><strong>{text("编辑提示", "Editing note")}</strong><p>{text("修改会立即反映在导出预览中。原始配置文件始终保持不变。", "Edits are reflected in the export preview. Your original file is never changed.")}</p></div></aside></section>;
  }

  return <main className="app-shell"><input ref={uploadRef} type="file" accept=".conf,.txt,text/plain" className="visually-hidden" onChange={handleUpload} /><header className="topbar"><div className="brand"><div className="brand-symbol"><span /></div><div><strong>Surge Studio</strong><small>{text("配置编辑器", "CONFIG EDITOR")}</small></div></div><div className="topbar-actions"><span className="local-status"><span />{text("本地模式", "Local only")}</span><div className="language-switch" role="group" aria-label="Language"><button className={language === "zh" ? "active" : ""} onClick={() => setLanguage("zh")}>中</button><button className={language === "en" ? "active" : ""} onClick={() => setLanguage("en")}>EN</button></div><button className="top-action" onClick={() => uploadRef.current?.click()}>↥ <span>{text("上传", "Upload")}</span></button><button className="top-action" onClick={loadBase}>＋ <span>{text("基础配置", "Baseline")}</span></button><button className="top-action" onClick={applyMainlandBaseline}>⌁ <span>{text("大陆优化", "CN baseline")}</span></button><button className="top-action top-action-primary" onClick={exportConfig}>↓ <span>{text("导出", "Export")}</span></button></div></header><div className="workspace"><aside className="sidebar"><div className="sidebar-top"><div className="workspace-label">{text("配置区块", "SECTIONS")}</div><button className="new-config" onClick={createSection} aria-label={text("添加区块", "Add section")}>＋</button></div><label className="search-box"><span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={text("搜索配置项", "Search config")} /><kbd>⌘ K</kbd></label><nav className="section-nav" aria-label={text("配置区块", "Config sections")}>{visibleSections.map((section) => { const meta = SECTION_META[section.name]; return <button className={`nav-item ${activeSection === section.name ? "active" : ""}`} key={section.name} onClick={() => setActiveSection(section.name)}><Icon>{meta?.icon ?? "□"}</Icon><span>{sectionLabel(section.name, language)}</span><em>{lineCount(section)}</em></button>; })}</nav><div className="sidebar-bottom"><div className="sidebar-file"><span className="file-icon">▤</span><div><strong>{config.sourceName}</strong><small>{text("当前编辑中", "Editing now")}</small></div></div><button className="sidebar-link" onClick={loadBase}>{text("重置为基础配置", "Reset baseline")}</button><div className="sidebar-build"><span className="cloud-mark">☁</span><span>{text("Cloudflare Pages 就绪", "Cloudflare Pages ready")}</span><i /></div></div></aside><section className="content-area"><div className="content-toolbar"><div className="breadcrumbs"><span>{text("配置", "Profile")}</span><b>/</b><strong>{currentSection ? sectionLabel(currentSection.name, language) : text("空配置", "Empty")}</strong></div><div className="toolbar-actions"><span className="source-name">{config.sourceName}</span><button className="toolbar-button" onClick={copyConfig}>⌘ {text("复制", "Copy")}</button><button className="toolbar-button export-button" onClick={exportConfig}>↓ {text("导出配置", "Export config")}</button></div></div><div className="content-scroll">{currentSection ? renderEditor(currentSection) : <div className="empty-state"><h3>{text("没有可编辑的区块", "No editable sections")}</h3></div>}</div><footer className="content-footer"><span>{text("上传、解析与导出均在本机浏览器完成", "Upload, parsing and export happen in this browser")}</span><span><a href="https://manual.nssurge.com/" target="_blank" rel="noreferrer">{text("Surge 手册", "Surge manual")}</a><i />{text("跟随系统外观", "System appearance")}</span></footer></section></div>{notice && <div className="toast"><span>✓</span>{notice}</div>}</main>;
}
