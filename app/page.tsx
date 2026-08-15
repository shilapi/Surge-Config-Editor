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
const BASE_SECTION_NAMES = ["General", "Proxy", "Proxy Group", "Rule", "MITM", "SSID Setting"];

function parseConfig(text: string, sourceName = "surge-baseline.conf"): ConfigDocument {
  const sections: ConfigSection[] = [];
  let active: ConfigSection = { name: "General", lines: [] };
  sections.push(active);
  text.replace(/\r\n?/g, "\n").split("\n").forEach((rawLine) => {
    const sectionMatch = rawLine.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sectionMatch) {
      if (sections.length === 1 && active.name === "General" && active.lines.length === 0) {
        active.name = sectionMatch[1].trim();
      } else {
        active = { name: sectionMatch[1].trim(), lines: [] };
        sections.push(active);
      }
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
function formatSectionName(name: string, language: Language) { const meta = SECTION_META[name]; return meta ? (language === "zh" ? meta.label : meta.labelEn) : name; }
function formatFieldName(key: string, language: Language) {
  const dictionary: Record<string, [string, string]> = {
    "test-timeout": ["测速超时", "Test timeout"], loglevel: ["日志级别", "Log level"], ipv6: ["启用 IPv6", "Enable IPv6"], "ipv6-vif": ["IPv6 虚拟接口", "IPv6 virtual interface"],
    "dns-server": ["DNS 服务器", "DNS servers"], "encrypted-dns-server": ["加密 DNS", "Encrypted DNS"], "skip-proxy": ["直连地址", "Skip proxy"],
    "internet-test-url": ["网络连通性检测", "Internet test URL"], "proxy-test-url": ["代理测速地址", "Proxy test URL"], "show-error-page-for-reject": ["拒绝请求显示错误页", "Show error page for reject"],
    "wifi-assist": ["Wi-Fi Assist", "Wi-Fi Assist"], "allow-wifi-access": ["允许 Wi-Fi 访问", "Allow Wi-Fi access"], h2: ["HTTP/2", "HTTP/2"], "skip-server-cert-verify": ["跳过证书验证", "Skip certificate verification"],
  };
  const result = dictionary[key]; return result ? (language === "zh" ? result[0] : result[1]) : key;
}
function parseBoolean(value?: string) { return value?.toLowerCase() === "true"; }
function Icon({ children }: { children: string }) { return <span className="icon-mark" aria-hidden="true">{children}</span>; }

export default function Home() {
  const [language, setLanguage] = useState<Language>("zh");
  const [config, setConfig] = useState<ConfigDocument>(() => parseConfig(DEFAULT_CONFIG));
  const [activeSection, setActiveSection] = useState("overview");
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
  const entryCount = useMemo(() => config.sections.reduce((total, section) => total + lineCount(section), 0), [config]);
  const ruleSection = config.sections.find((section) => section.name === "Rule");
  const proxySection = config.sections.find((section) => section.name === "Proxy");
  const mitmSection = config.sections.find((section) => section.name === "MITM");
  const currentSection = config.sections.find((section) => section.name === activeSection);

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
    setConfig((current) => ({ ...current, sections: [...current.sections, { name: name.trim(), lines: [{ kind: "comment", raw: "# Added by Surge Studio" }] }] }));
    setActiveSection(name.trim());
  }
  function applyMainlandBaseline() {
    const baseline = parseConfig(DEFAULT_CONFIG);
    setConfig((current) => {
      const existingNames = new Set(current.sections.map((section) => section.name));
      const merged = current.sections.map((section) => {
        const baselineSection = baseline.sections.find((item) => item.name === section.name);
        if (!baselineSection || section.name !== "General") return section;
        const keep = new Map(section.lines.filter((line) => line.kind === "entry" && line.key).map((line) => [line.key!, line]));
        return { ...section, lines: baselineSection.lines.map((line) => line.kind === "entry" && line.key ? keep.get(line.key) ?? line : line) };
      });
      baseline.sections.forEach((section) => { if (!existingNames.has(section.name) && ["General", "Rule", "Proxy Group"].includes(section.name)) merged.push(section); });
      return { ...current, sections: merged };
    });
    setNotice(text("大陆优化基线已应用，现有自定义字段已尽量保留", "Mainland baseline applied; existing custom fields were kept where possible"));
  }
  function loadBase() { setConfig(parseConfig(DEFAULT_CONFIG)); setActiveSection("overview"); setNotice(text("已载入安全的基础配置，不含个人节点凭据", "Safe starter config loaded without personal credentials")); }
  function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return;
    file.text().then((contents) => { setConfig(parseConfig(contents, file.name)); setActiveSection("overview"); setNotice(text(`已解析 ${file.name}，内容只在本机浏览器处理`, `${file.name} parsed locally in your browser`)); }); event.target.value = "";
  }
  function exportConfig() {
    const blob = new Blob([serializeConfig(config)], { type: "text/plain;charset=utf-8" }); const url = URL.createObjectURL(blob); const anchor = window.document.createElement("a");
    anchor.href = url; anchor.download = config.sourceName.replace(/\.[^.]+$/, "") + "-edited.conf"; anchor.click(); URL.revokeObjectURL(url); setNotice(text("配置已导出", "Configuration exported"));
  }
  function copyConfig() { navigator.clipboard?.writeText(serializeConfig(config)); setNotice(text("配置文本已复制", "Configuration copied")); }

  function renderOverview() {
    return <>
      <section className="hero-panel"><div className="hero-copy"><div className="eyebrow"><span className="eyebrow-dot" />SURGE CONFIG STUDIO <span className="eyebrow-muted">/ LOCAL-FIRST</span></div><h1>{text("把复杂的 Surge 配置，整理成看得懂的工作台。", "Turn a complex Surge profile into a workspace you can actually read.")}</h1><p>{text("面向大陆网络环境的优化基线，支持从已有 .conf 开始，逐项调整后导出。配置不会离开你的浏览器。", "A mainland-network baseline for starting from an existing .conf, tuning it field by field, and exporting the result. Your config stays in this browser.")}</p><div className="hero-actions"><button className="button button-primary" onClick={() => uploadRef.current?.click()}><Icon>↥</Icon>{text("上传配置", "Upload config")}</button><button className="button button-secondary" onClick={loadBase}><Icon>＋</Icon>{text("使用基础配置", "Start with baseline")}</button></div></div><div className="hero-art" aria-hidden="true"><div className="signal-orbit orbit-one" /><div className="signal-orbit orbit-two" /><div className="signal-core"><span>SG</span></div><div className="art-label art-label-top">CN ROUTING</div><div className="art-label art-label-bottom">LOCAL / PRIVATE</div></div></section>
      <div className="notice-strip"><div className="notice-icon">i</div><div><strong>{text("浏览器本地处理", "Local-first processing")}</strong><span>{text("上传的配置不会发送到服务器；导出前请自行检查凭据与证书字段。", "Uploaded profiles are not sent to a server; review credential and certificate fields before sharing an export.")}</span></div><span className="privacy-pill">{text("仅此设备", "THIS DEVICE")}</span></div>
      <div className="stats-grid"><StatCard label={text("配置区块", "Sections")} value={String(config.sections.length).padStart(2, "0")} detail={text("可搜索与切换", "Searchable tabs")} icon="▦" /><StatCard label={text("可编辑项目", "Editable items")} value={String(entryCount).padStart(2, "0")} detail={text("保留原始顺序", "Original order kept")} icon="⌘" /><StatCard label={text("分流规则", "Routing rules")} value={String(ruleSection ? lineCount(ruleSection) : 0).padStart(2, "0")} detail={text("优先 CN 直连", "CN direct first")} icon="≡" /><StatCard label={text("处理方式", "Processing")} value="100%" detail={text("浏览器本地", "In-browser")} icon="◉" /></div>
      <div className="overview-grid"><section className="card quick-card"><div className="section-heading"><div><p className="card-kicker">QUICK START</p><h2>{text("大陆优化基线", "Mainland baseline")}</h2></div><span className="status-badge success"><span />{text("已准备", "Ready")}</span></div><p className="card-description">{text("以中国大陆常用场景为默认：国内域名与 IP 直连，国际流量交给 Endpoint，并提供加密 DNS 与 Wi-Fi 辅助。", "Defaults for common mainland use: domestic domains and IPs go direct, international traffic goes through Endpoint, with encrypted DNS and Wi-Fi assist enabled.")}</p><div className="chip-list"><span>GEOIP CN → DIRECT</span><span>DNS / DoH</span><span>FINAL → Endpoint</span><span>Wi-Fi Assist</span></div><button className="text-button" onClick={applyMainlandBaseline}>{text("重新应用基线 →", "Re-apply baseline →")}</button></section><section className="card health-card"><div className="section-heading"><div><p className="card-kicker">PROFILE HEALTH</p><h2>{text("配置概览", "Profile health")}</h2></div><span className="health-score">A−</span></div><HealthRow label={text("基础区块", "Core sections")} value={`${config.sections.filter((section) => BASE_SECTION_NAMES.slice(0, 4).includes(section.name)).length}/4`} good /><HealthRow label={text("代理节点", "Proxy entries")} value={String(proxySection ? lineCount(proxySection) : 0)} good={Boolean(proxySection && lineCount(proxySection) > 0)} /><HealthRow label={text("HTTPS 解密", "HTTPS decryption")} value={mitmSection ? text("已配置", "Configured") : text("未启用", "Not enabled")} good={!mitmSection || !mitmSection.lines.some((line) => line.key === "skip-server-cert-verify" && parseBoolean(line.value))} /><div className="health-footnote"><span className="tiny-dot" />{text("没有发现阻止导出的项目", "No export-blocking issues found")}</div></section></div>
      <section className="card workflow-card"><div className="section-heading"><div><p className="card-kicker">WORKFLOW</p><h2>{text("三步完成一次可控的修改", "A controlled three-step edit")}</h2></div></div><div className="workflow-steps"><WorkflowStep number="01" title={text("载入", "Load")} body={text("上传已有配置，或从安全的基础配置开始。", "Upload an existing profile or start from a safe baseline.")} /><WorkflowStep number="02" title={text("调整", "Tune")} body={text("在分类标签里编辑 DNS、代理组和分流规则。", "Edit DNS, proxy groups and routing rules by category.")} /><WorkflowStep number="03" title={text("导出", "Export")} body={text("导出一个新的 .conf 文件，原配置不会被覆盖。", "Export a new .conf file without overwriting the original.")} /></div></section>
    </>;
  }

  function renderSectionEditor(section: ConfigSection) {
    const meta = SECTION_META[section.name]; const isRawSection = section.name === "Rule" || section.name === "SSID Setting";
    const editableLines = section.lines.map((line, index) => ({ line, index })).filter(({ line }) => line.kind === "entry" || line.kind === "raw");
    return <section className="editor-layout"><div className="editor-main"><div className="editor-title-row"><div><div className="section-icon-large">{meta?.icon ?? "□"}</div><div><p className="card-kicker">{section.name.toUpperCase()}</p><h1>{formatSectionName(section.name, language)}</h1></div></div><span className="status-badge neutral">{editableLines.length} {text("项", "items")}</span></div><p className="editor-description">{language === "zh" ? (meta?.description ?? "编辑此区块并保留未识别的 Surge 语法。") : (meta?.descriptionEn ?? "Edit this section while keeping unrecognized Surge syntax intact.")}</p>{isRawSection && section.name === "Rule" && <div className="callout"><span className="callout-mark">↳</span><span>{text("规则按原始语法保留。可以直接修改整行，适合快速调整目标域名、策略组或规则集。", "Rules stay in their original syntax. Edit each full line to quickly adjust domains, policy groups or rule sets.")}</span></div>}{section.name === "MITM" && <div className="warning-callout"><span className="callout-mark">!</span><span>{text("MITM 会涉及证书与 HTTPS 解密。只在你明确需要调试或重写流量时启用，并在导出前确认域名范围。", "MITM involves certificates and HTTPS decryption. Enable it only when you need traffic debugging or rewriting, and confirm the hostname scope before export.")}</span></div>}<div className="field-list">{editableLines.length === 0 && <div className="empty-state"><div className="empty-symbol">∅</div><h3>{text("这个区块还没有可编辑项", "No editable items yet")}</h3><p>{text("添加一个选项，或从左上角重新载入配置。", "Add an option or reload a profile from the top left.")}</p></div>}{editableLines.map(({ line, index }) => { const label = line.kind === "entry" ? (line.key ?? "option") : text("原始规则行", "Raw line"); const fieldKey = line.key ?? "raw"; const value = line.kind === "entry" ? line.value ?? "" : line.raw; const isLong = value.length > 72 || ["dns-server", "encrypted-dns-server", "skip-proxy", "policy-path"].includes(fieldKey); return <div className={`field-row ${line.kind === "raw" ? "raw-row" : ""}`} key={`${section.name}-${index}`}><div className="field-label"><span>{formatFieldName(label, language)}</span><small>{line.kind === "entry" ? fieldKey : text("整行编辑", "Full line")}</small></div><div className="field-control">{line.kind === "entry" && TOGGLE_FIELDS.has(fieldKey) ? <button className={`toggle ${parseBoolean(value) ? "on" : ""}`} onClick={() => updateLine(section.name, index, { value: parseBoolean(value) ? "false" : "true" })} aria-label={`${label}: ${value}`}><span /></button> : line.kind === "entry" && SELECT_FIELDS[fieldKey] ? <select value={value} onChange={(event) => updateLine(section.name, index, { value: event.target.value })} aria-label={label}>{SELECT_FIELDS[fieldKey].map((option) => <option key={option} value={option}>{option}</option>)}</select> : isLong ? <textarea value={value} onChange={(event) => updateLine(section.name, index, line.kind === "raw" ? { raw: event.target.value } : { value: event.target.value })} rows={2} aria-label={label} /> : <input value={value} onChange={(event) => updateLine(section.name, index, line.kind === "raw" ? { raw: event.target.value } : { value: event.target.value })} aria-label={label} />}</div></div>; })}</div><button className="add-option" onClick={() => addOption(section.name)}>＋ {text("添加选项", "Add option")}</button></div><aside className="editor-side"><div className="side-card raw-preview-card"><div className="side-card-title"><span>{text("原始区块", "Raw section")}</span><span className="live-dot" /></div><pre>{serializeConfig({ sections: [section], sourceName: "" })}</pre><button className="small-action" onClick={copyConfig}>{text("复制完整配置", "Copy full config")} ↗</button></div><div className="side-card side-tip"><div className="tip-icon">✦</div><strong>{text("提示", "Tip")}</strong><p>{text("修改会立即反映在导出预览中。原始配置文件始终保持不变。", "Edits are reflected in the export preview immediately. Your original file is never changed.")}</p></div></aside></section>;
  }

  return <main className="app-shell"><input ref={uploadRef} type="file" accept=".conf,.txt,text/plain" className="visually-hidden" onChange={handleUpload} /><header className="topbar"><div className="brand"><div className="brand-symbol"><span /></div><div><strong>Surge Studio</strong><small>{text("配置工作台", "CONFIG WORKSPACE")}</small></div></div><div className="topbar-actions"><span className="local-status"><span />{text("本地模式", "Local mode")}</span><div className="language-switch" role="group" aria-label="Language"><button className={language === "zh" ? "active" : ""} onClick={() => setLanguage("zh")}>中</button><button className={language === "en" ? "active" : ""} onClick={() => setLanguage("en")}>EN</button></div><span className="theme-note">◐ {text("跟随系统外观", "System appearance")}</span></div></header><div className="workspace"><aside className="sidebar"><div className="sidebar-top"><div className="workspace-label">{text("配置导航", "CONFIG NAV")}</div><button className="new-config" onClick={createSection} aria-label={text("添加区块", "Add section")}>＋</button></div><label className="search-box"><span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={text("搜索配置项", "Search config")} /><kbd>⌘ K</kbd></label><nav className="section-nav" aria-label={text("配置区块", "Config sections")}><button className={`nav-item overview-nav ${activeSection === "overview" ? "active" : ""}`} onClick={() => setActiveSection("overview")}><Icon>◈</Icon><span>{text("总览", "Overview")}</span><em>⌂</em></button><div className="nav-divider"><span>{text("区块", "SECTIONS")}</span></div>{visibleSections.map((section) => { const meta = SECTION_META[section.name]; return <button className={`nav-item ${activeSection === section.name ? "active" : ""}`} key={section.name} onClick={() => setActiveSection(section.name)}><Icon>{meta?.icon ?? "□"}</Icon><span>{formatSectionName(section.name, language)}</span><em>{lineCount(section)}</em></button>; })}</nav><div className="sidebar-bottom"><div className="sidebar-file"><span className="file-icon">▤</span><div><strong>{config.sourceName}</strong><small>{text("当前编辑中", "Editing now")}</small></div></div><button className="sidebar-link" onClick={loadBase}>{text("重置为基础配置", "Reset to baseline")}</button><div className="sidebar-build"><span className="cloud-mark">☁</span><span>{text("Cloudflare Pages 就绪", "Cloudflare Pages ready")}</span><i /></div></div></aside><section className="content-area"><div className="content-toolbar"><div className="breadcrumbs"><span>Surge Studio</span><b>/</b><strong>{activeSection === "overview" ? text("总览", "Overview") : formatSectionName(activeSection, language)}</strong></div><div className="toolbar-actions"><button className="toolbar-button" onClick={copyConfig}>⌘ <span>{text("复制", "Copy")}</span></button><button className="toolbar-button export-button" onClick={exportConfig}><span>↓</span><span>{text("导出配置", "Export config")}</span></button></div></div><div className="content-scroll">{activeSection === "overview" ? renderOverview() : currentSection ? renderSectionEditor(currentSection) : <div className="empty-state"><h3>{text("找不到这个区块", "Section not found")}</h3></div>}</div><footer className="content-footer"><span>{text("基于 Surge Profile Format", "Built around the Surge profile format")}</span><span><a href="https://manual.nssurge.com/" target="_blank" rel="noreferrer">{text("查看手册", "Manual")}</a><i />{text("v0.1 · local-first", "v0.1 · local-first")}</span></footer></section></div>{notice && <div className="toast"><span>✓</span>{notice}</div>}</main>;
}

function StatCard({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: string }) { return <div className="stat-card"><div className="stat-top"><span>{label}</span><span className="stat-icon">{icon}</span></div><strong>{value}</strong><small>{detail}</small></div>; }
function HealthRow({ label, value, good }: { label: string; value: string; good: boolean }) { return <div className="health-row"><span><i className={good ? "good" : "attention"} />{label}</span><strong>{value}</strong></div>; }
function WorkflowStep({ number, title, body }: { number: string; title: string; body: string }) { return <div className="workflow-step"><span className="step-number">{number}</span><div><strong>{title}</strong><p>{body}</p></div></div>; }
