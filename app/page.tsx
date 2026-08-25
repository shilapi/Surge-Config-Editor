
"use client";

import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { ConfigDocument, ConfigLine, ConfigSection, isCommentLine, parseConfig, serializeConfig } from "./config";
import { issueKey, normalizeConfigReferences, validateConfigOutput } from "./validation";
import type { ConfigIssue } from "./validation";
import { createWorkspaceFile, createWorkspaceState, parseWorkspaceState, WorkspaceState, WORKSPACE_STORAGE_KEY } from "./workspace";

type Language = "zh" | "en";
type ParamKind = "input" | "textarea" | "toggle" | "select";
type ParamSpec = { key: string; zh: string; en: string; kind?: ParamKind; options?: string[] };
type ProxyDraft = { method: string; positional: string[]; extras: string[]; options: Record<string, string[]> };
type GroupDraft = { method: string; members: string[]; options: Record<string, string[]> };

const DEFAULT_CONFIG = [
  "[General]",
  "test-timeout = 3",
  "loglevel = notify",
  "ipv6 = true",
  "ipv6-vif = auto",
  "dns-server = 223.5.5.5, 119.29.29.29",
  "encrypted-dns-server = https://dns.alidns.com/dns-query, https://doh.pub/dns-query",
  "skip-proxy = 127.0.0.0/8, 192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12, localhost, *.local",
  "internet-test-url = http://connectivitycheck.platform.hicloud.com/generate_204",
  "proxy-test-url = http://cp.cloudflare.com/generate_204",
  "show-error-page-for-reject = true",
  "wifi-assist = true",
  "allow-wifi-access = true",
  "",
  "[Proxy]",
  "DIRECT = direct",
  "REJECT = reject",
  "US Premium = https, example.com, 443, sni=example.com, skip-cert-verify=false",
  "HK Relay = anytls, example.com, 443, password=change-me, sni=example.com",
  "",
  "[Proxy Group]",
  "Endpoint = select, DIRECT, \"US Premium\", \"HK Relay\", REJECT, no-alert=0",
  "Mainland Optimized = select, DIRECT, Endpoint, no-alert=0",
  "Auto = url-test, \"US Premium\", \"HK Relay\", url=http://cp.cloudflare.com/generate_204, interval=600",
  "",
  "[Rule]",
  "RULE-SET,https://ruleset.skk.moe/List/non_ip/domestic.conf,DIRECT,extended-matching",
  "RULE-SET,https://ruleset.skk.moe/List/non_ip/global.conf,Endpoint,extended-matching",
  "GEOIP,CN,DIRECT",
  "DOMAIN-SUFFIX,example.cn,DIRECT",
  "FINAL,Endpoint,dns-failed",
  "",
  "[MITM]",
  "h2 = true",
  "skip-server-cert-verify = false",
  ""
].join("\n");

const SECTION_META: Record<string, { label: string; labelEn: string; icon: string; description: string; descriptionEn: string }> = {
  General: { label: "通用设置", labelEn: "General", icon: "◌", description: "网络、DNS 与本机连接行为", descriptionEn: "Network, DNS and local connectivity behavior" },
  Proxy: { label: "代理节点", labelEn: "Proxies", icon: "⌁", description: "按代理方式拆解编辑服务器、端口与协议参数", descriptionEn: "Edit servers, ports and protocol parameters by proxy method" },
  "Proxy Group": { label: "策略组", labelEn: "Proxy groups", icon: "◇", description: "按策略组筛选方式编辑成员与测速参数", descriptionEn: "Edit members and testing parameters by group method" },
  Rule: { label: "分流规则", labelEn: "Rules", icon: "≡", description: "将原始规则拆成分流方式与对应参数", descriptionEn: "Break each rule into a routing method and its parameters" },
  MITM: { label: "HTTPS 解密", labelEn: "MITM", icon: "▣", description: "按需管理证书与 HTTPS 解密选项", descriptionEn: "Manage certificates and HTTPS decryption when needed" },
  "SSID Setting": { label: "网络环境", labelEn: "SSID settings", icon: "⌁", description: "为特定 Wi-Fi 配置覆盖项", descriptionEn: "Overrides for specific Wi-Fi networks" }
};

const GENERAL_SELECT_FIELDS: Record<string, string[]> = {
  loglevel: ["verbose", "notify", "warning", "error"],
  "ipv6-vif": ["auto", "always", "never"],
  "udp-policy-not-supported-behaviour": ["DIRECT", "REJECT", "fallback"]
};

const PROXY_METHODS = ["direct", "reject", "reject-tin", "reject-drop", "http", "https", "h2-connect", "socks5", "socks5-tls", "ss", "ssr", "vmess", "trojan", "tuic", "anytls", "hysteria", "hysteria2", "wireguard", "ssh", "snell", "tailscale", "trust-tunnel", "external"];
const PROXY_METHOD_SPECS: Record<string, { zh: string; en: string; positional?: ParamSpec[]; options?: ParamSpec[] }> = {
  direct: { zh: "直连", en: "Direct" },
  reject: { zh: "拒绝", en: "Reject" },
  "reject-tin": { zh: "拒绝（Tin）", en: "Reject Tin" },
  "reject-drop": { zh: "拒绝丢弃", en: "Reject Drop" },
  http: { zh: "HTTP", en: "HTTP", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }, { key: "username", zh: "用户名", en: "Username" }, { key: "password", zh: "密码", en: "Password" }], options: [{ key: "always-use-connect", zh: "始终使用 CONNECT", en: "Always use CONNECT", kind: "toggle" }, { key: "headers", zh: "请求头", en: "Headers", kind: "textarea" }] },
  https: { zh: "HTTPS", en: "HTTPS", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }, { key: "username", zh: "用户名", en: "Username" }, { key: "password", zh: "密码", en: "Password" }], options: [{ key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }, { key: "server-cert-fingerprint-sha256", zh: "证书 SHA-256 指纹", en: "Certificate SHA-256 fingerprint" }, { key: "alpn", zh: "ALPN", en: "ALPN" }, { key: "always-use-connect", zh: "始终使用 CONNECT", en: "Always use CONNECT", kind: "toggle" }, { key: "headers", zh: "请求头", en: "Headers", kind: "textarea" }] },
  "h2-connect": { zh: "HTTP/2 CONNECT", en: "HTTP/2 CONNECT", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }, { key: "headers", zh: "请求头", en: "Headers", kind: "textarea" }, { key: "max-streams", zh: "最大并发流", en: "Max streams" }] },
  socks5: { zh: "SOCKS5", en: "SOCKS5", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }, { key: "username", zh: "用户名", en: "Username" }, { key: "password", zh: "密码", en: "Password" }], options: [{ key: "udp-relay", zh: "UDP Relay", en: "UDP relay", kind: "toggle" }] },
  "socks5-tls": { zh: "SOCKS5 TLS", en: "SOCKS5 TLS", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }, { key: "username", zh: "用户名", en: "Username" }, { key: "password", zh: "密码", en: "Password" }], options: [{ key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }] },
  ss: { zh: "Shadowsocks", en: "Shadowsocks", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "encrypt-method", zh: "加密方式", en: "Encryption method" }, { key: "password", zh: "密码", en: "Password" }, { key: "udp-relay", zh: "UDP Relay", en: "UDP relay", kind: "toggle" }, { key: "obfs", zh: "混淆", en: "Obfuscation" }, { key: "obfs-host", zh: "混淆主机", en: "Obfuscation host" }, { key: "obfs-uri", zh: "混淆 URI", en: "Obfuscation URI" }, { key: "udp-port", zh: "UDP 端口", en: "UDP port" }] },
  ssr: { zh: "ShadowsocksR", en: "ShadowsocksR", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "encrypt-method", zh: "加密方式", en: "Encryption method" }, { key: "password", zh: "密码", en: "Password" }, { key: "protocol", zh: "协议", en: "Protocol" }, { key: "protocol-param", zh: "协议参数", en: "Protocol parameter" }, { key: "obfs", zh: "混淆", en: "Obfuscation" }, { key: "obfs-param", zh: "混淆参数", en: "Obfuscation parameter" }] },
  vmess: { zh: "VMess", en: "VMess", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "username", zh: "UUID / 用户名", en: "UUID / username" }, { key: "tls", zh: "TLS", en: "TLS", kind: "toggle" }, { key: "sni", zh: "SNI", en: "SNI" }, { key: "ws", zh: "WebSocket", en: "WebSocket", kind: "toggle" }, { key: "ws-path", zh: "WS 路径", en: "WS path" }, { key: "ws-headers", zh: "WS Headers", en: "WS headers", kind: "textarea" }] },
  trojan: { zh: "Trojan", en: "Trojan", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "password", zh: "密码", en: "Password" }, { key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }] },
  tuic: { zh: "TUIC", en: "TUIC", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "token", zh: "Token", en: "Token" }, { key: "password", zh: "密码", en: "Password" }, { key: "sni", zh: "SNI", en: "SNI" }, { key: "alpn", zh: "ALPN", en: "ALPN" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }] },
  anytls: { zh: "AnyTLS", en: "AnyTLS", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "password", zh: "密码", en: "Password" }, { key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }] },
  hysteria: { zh: "Hysteria", en: "Hysteria", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "password", zh: "密码", en: "Password" }, { key: "auth", zh: "认证", en: "Auth" }, { key: "download-bandwidth", zh: "下行带宽", en: "Download bandwidth" }, { key: "upload-bandwidth", zh: "上行带宽", en: "Upload bandwidth" }, { key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }] },
  hysteria2: { zh: "Hysteria 2", en: "Hysteria 2", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "password", zh: "密码", en: "Password" }, { key: "obfs", zh: "混淆", en: "Obfuscation" }, { key: "obfs-password", zh: "混淆密码", en: "Obfuscation password" }, { key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }] },
  wireguard: { zh: "WireGuard", en: "WireGuard", options: [{ key: "section", zh: "WireGuard 区块", en: "WireGuard section" }] },
  ssh: { zh: "SSH", en: "SSH", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }, { key: "username", zh: "用户名", en: "Username" }, { key: "password", zh: "密码", en: "Password" }], options: [{ key: "private-key", zh: "私钥", en: "Private key", kind: "textarea" }, { key: "host-key", zh: "Host key", en: "Host key" }] },
  snell: { zh: "Snell", en: "Snell", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "psk", zh: "PSK", en: "PSK" }, { key: "version", zh: "版本", en: "Version" }, { key: "reuse", zh: "连接复用", en: "Reuse", kind: "toggle" }, { key: "obfs", zh: "混淆", en: "Obfuscation" }, { key: "obfs-host", zh: "混淆主机", en: "Obfuscation host" }, { key: "obfs-uri", zh: "混淆 URI", en: "Obfuscation URI" }] },
  tailscale: { zh: "Tailscale", en: "Tailscale", options: [{ key: "section-name", zh: "Tailscale 区块", en: "Tailscale section" }] },
  "trust-tunnel": { zh: "Trust Tunnel", en: "Trust Tunnel", positional: [{ key: "server", zh: "服务器", en: "Server" }, { key: "port", zh: "端口", en: "Port" }], options: [{ key: "username", zh: "用户名", en: "Username" }, { key: "password", zh: "密码", en: "Password" }, { key: "sni", zh: "SNI", en: "SNI" }, { key: "skip-cert-verify", zh: "跳过证书验证", en: "Skip certificate verification", kind: "toggle" }] },
  external: { zh: "External", en: "External", options: [{ key: "exec", zh: "可执行文件", en: "Executable", kind: "textarea" }, { key: "args", zh: "启动参数（每行一个）", en: "Arguments (one per line)", kind: "textarea" }, { key: "local-port", zh: "本地端口", en: "Local port" }, { key: "addresses", zh: "排除地址", en: "Excluded addresses", kind: "textarea" }] }
};

const GROUP_METHODS = ["select", "url-test", "fallback", "load-balance", "subnet", "ssid", "smart"];
const GROUP_METHOD_LABELS: Record<string, { zh: string; en: string }> = {
  select: { zh: "手动选择", en: "Select" }, "url-test": { zh: "URL 测速", en: "URL test" }, fallback: { zh: "故障转移", en: "Fallback" }, "load-balance": { zh: "负载均衡", en: "Load balance" }, subnet: { zh: "网络环境", en: "Subnet" }, ssid: { zh: "SSID（兼容）", en: "SSID (legacy)" }, smart: { zh: "智能选择", en: "Smart" }
};
const GROUP_OPTION_SPECS: Record<string, ParamSpec[]> = {
  select: [{ key: "no-alert", zh: "不弹出提醒", en: "No alert", kind: "select", options: ["0", "1"] }, { key: "hidden", zh: "隐藏策略组", en: "Hidden", kind: "select", options: ["0", "1"] }, { key: "include-all-proxies", zh: "包含全部代理", en: "Include all proxies", kind: "select", options: ["0", "1"] }, { key: "include-other-group", zh: "包含其他策略组", en: "Include other groups" }, { key: "policy-path", zh: "外部策略路径", en: "Policy path", kind: "textarea" }, { key: "update-interval", zh: "更新间隔（秒）", en: "Update interval (s)" }, { key: "icon-url", zh: "图标 URL", en: "Icon URL" }],
  "url-test": [{ key: "url", zh: "测速 URL", en: "Test URL" }, { key: "timeout", zh: "超时（秒）", en: "Timeout (s)" }, { key: "interval", zh: "测速间隔（秒）", en: "Interval (s)" }, { key: "tolerance", zh: "容差（毫秒）", en: "Tolerance (ms)" }, { key: "evaluate-before-use", zh: "首次使用前测速", en: "Evaluate before use", kind: "select", options: ["0", "1"] }, { key: "no-alert", zh: "不弹出提醒", en: "No alert", kind: "select", options: ["0", "1"] }, { key: "hidden", zh: "隐藏策略组", en: "Hidden", kind: "select", options: ["0", "1"] }],
  fallback: [{ key: "url", zh: "检测 URL", en: "Check URL" }, { key: "timeout", zh: "超时（秒）", en: "Timeout (s)" }, { key: "interval", zh: "检测间隔（秒）", en: "Interval (s)" }, { key: "no-alert", zh: "不弹出提醒", en: "No alert", kind: "select", options: ["0", "1"] }, { key: "hidden", zh: "隐藏策略组", en: "Hidden", kind: "select", options: ["0", "1"] }],
  "load-balance": [{ key: "url", zh: "检测 URL", en: "Check URL" }, { key: "timeout", zh: "超时（秒）", en: "Timeout (s)" }, { key: "interval", zh: "检测间隔（秒）", en: "Interval (s)" }, { key: "persistent", zh: "按主机保持策略", en: "Persistent by host", kind: "select", options: ["0", "1"] }, { key: "no-alert", zh: "不弹出提醒", en: "No alert", kind: "select", options: ["0", "1"] }, { key: "hidden", zh: "隐藏策略组", en: "Hidden", kind: "select", options: ["0", "1"] }],
  subnet: [{ key: "default", zh: "默认策略", en: "Default policy" }, { key: "cellular", zh: "蜂窝网络策略", en: "Cellular policy" }, { key: "no-alert", zh: "不弹出提醒", en: "No alert", kind: "select", options: ["0", "1"] }, { key: "hidden", zh: "隐藏策略组", en: "Hidden", kind: "select", options: ["0", "1"] }],
  ssid: [{ key: "default", zh: "默认策略", en: "Default policy" }, { key: "cellular", zh: "蜂窝网络策略", en: "Cellular policy" }, { key: "no-alert", zh: "不弹出提醒", en: "No alert", kind: "select", options: ["0", "1"] }],
  smart: [{ key: "include-other-group", zh: "包含其他策略组", en: "Include other groups" }, { key: "policy-regex-filter", zh: "策略名称正则筛选", en: "Policy regex filter" }, { key: "evaluate-before-use", zh: "首次使用前测速", en: "Evaluate before use", kind: "select", options: ["0", "1"] }, { key: "no-alert", zh: "不弹出提醒", en: "No alert", kind: "select", options: ["0", "1"] }, { key: "hidden", zh: "隐藏策略组", en: "Hidden", kind: "select", options: ["0", "1"] }, { key: "include-all-proxies", zh: "包含全部代理", en: "Include all proxies", kind: "select", options: ["0", "1"] }, { key: "url", zh: "测速 URL", en: "Check URL" }, { key: "interval", zh: "检测间隔（秒）", en: "Interval (s)" }],
  external: [{ key: "external-url", zh: "外部策略 URL", en: "External policy URL" }, { key: "policy-path", zh: "策略文件路径", en: "Policy path" }, { key: "update-interval", zh: "更新间隔（秒）", en: "Update interval (s)" }]
};

const RULE_METHODS = ["DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD", "DOMAIN-WILDCARD", "IP-CIDR", "IP-CIDR6", "IP-ASN", "GEOIP", "RULE-SET", "PROCESS-NAME", "USER-AGENT", "URL-REGEX", "AND", "OR", "NOT", "SCRIPT", "FINAL", "MATCH"];
const RULE_SPECS: Record<string, ParamSpec[]> = {
  DOMAIN: [{ key: "pattern", zh: "域名", en: "Domain" }, { key: "policy", zh: "策略", en: "Policy" }],
  "DOMAIN-SUFFIX": [{ key: "pattern", zh: "域名后缀", en: "Domain suffix" }, { key: "policy", zh: "策略", en: "Policy" }],
  "DOMAIN-KEYWORD": [{ key: "pattern", zh: "域名关键词", en: "Domain keyword" }, { key: "policy", zh: "策略", en: "Policy" }],
  "DOMAIN-WILDCARD": [{ key: "pattern", zh: "通配域名", en: "Wildcard domain" }, { key: "policy", zh: "策略", en: "Policy" }],
  "IP-CIDR": [{ key: "cidr", zh: "CIDR 网段", en: "CIDR" }, { key: "policy", zh: "策略", en: "Policy" }, { key: "options", zh: "附加选项", en: "Options" }],
  "IP-CIDR6": [{ key: "cidr", zh: "IPv6 网段", en: "IPv6 CIDR" }, { key: "policy", zh: "策略", en: "Policy" }, { key: "options", zh: "附加选项", en: "Options" }],
  "IP-ASN": [{ key: "asn", zh: "ASN", en: "ASN" }, { key: "policy", zh: "策略", en: "Policy" }],
  GEOIP: [{ key: "country", zh: "国家/地区代码", en: "Country code" }, { key: "policy", zh: "策略", en: "Policy" }, { key: "options", zh: "附加选项", en: "Options" }],
  "RULE-SET": [{ key: "ruleset", zh: "规则集 URL", en: "Ruleset URL", kind: "textarea" }, { key: "policy", zh: "策略", en: "Policy" }, { key: "options", zh: "附加选项", en: "Options" }],
  "PROCESS-NAME": [{ key: "process", zh: "进程名", en: "Process name" }, { key: "policy", zh: "策略", en: "Policy" }],
  "USER-AGENT": [{ key: "pattern", zh: "User-Agent", en: "User-Agent", kind: "textarea" }, { key: "policy", zh: "策略", en: "Policy" }],
  "URL-REGEX": [{ key: "regex", zh: "正则表达式", en: "Regular expression", kind: "textarea" }, { key: "policy", zh: "策略", en: "Policy" }],
  AND: [{ key: "expression", zh: "条件表达式", en: "Expression", kind: "textarea" }, { key: "policy", zh: "策略", en: "Policy" }],
  OR: [{ key: "expression", zh: "条件表达式", en: "Expression", kind: "textarea" }, { key: "policy", en: "Policy", zh: "策略" }],
  NOT: [{ key: "expression", zh: "条件表达式", en: "Expression", kind: "textarea" }, { key: "policy", zh: "策略", en: "Policy" }],
  SCRIPT: [{ key: "script", zh: "脚本名", en: "Script" }, { key: "policy", zh: "策略", en: "Policy" }, { key: "timeout", zh: "超时（秒）", en: "Timeout (s)" }],
  FINAL: [{ key: "policy", zh: "最终策略", en: "Final policy" }, { key: "options", zh: "附加选项", en: "Options" }],
  MATCH: [{ key: "policy", zh: "策略", en: "Policy" }]
};

const BUILTIN_POLICY_TARGETS = ["DIRECT", "REJECT", "REJECT-TIN", "REJECT-DROP"];
const SKK_RULESETS = [
  { label: "国内直连", labelEn: "Domestic direct", path: "non_ip/domestic.conf" },
  { label: "国际代理", labelEn: "Global proxy", path: "non_ip/global.conf" },
  { label: "广告拦截", labelEn: "Reject", path: "non_ip/reject.conf" },
  { label: "AI 服务", labelEn: "AI services", path: "non_ip/ai.conf" },
  { label: "Telegram", labelEn: "Telegram", path: "non_ip/telegram.conf" },
  { label: "流媒体", labelEn: "Streaming", path: "non_ip/stream.conf" },
  { label: "中国 IP", labelEn: "China IP", path: "ip/china_ip.conf" },
  { label: "局域网", labelEn: "LAN", path: "non_ip/lan.conf" },
];

function policyTargets(config: ConfigDocument, excludeGroupName?: string) {
  const names = config.sections.flatMap((section) => {
    if (section.name === "Proxy") return section.lines.filter((line) => line.kind === "entry" && line.key).map((line) => line.key as string);
    if (section.name === "Proxy Group") return section.lines.filter((line) => line.kind === "entry" && line.key && line.key !== excludeGroupName).map((line) => line.key as string);
    return [];
  });
  return Array.from(new Set(BUILTIN_POLICY_TARGETS.concat(names)));
}

function tokenize(value: string) {
  const tokens: string[] = [];
  let current = "";
  let quote = "";
  let escaped = false;
  for (const char of value) {
    if (escaped) { current += char; escaped = false; continue; }
    if (char === "\\" && quote) { escaped = true; continue; }
    if ((char === "\"" || char === "'") && (!quote || quote === char)) { quote = quote ? "" : char; continue; }
    if (char === "," && !quote) { tokens.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (current.trim() || value.endsWith(",")) tokens.push(current.trim());
  return tokens;
}

function formatToken(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /[\s,]/.test(trimmed) ? "\"" + trimmed.replaceAll("\"", "\\\"") + "\"" : trimmed;
}

function parseKeyValueTokens(tokens: string[]) {
  const options: Record<string, string[]> = {};
  const positional: string[] = [];
  tokens.forEach((token) => {
    const separator = token.indexOf("=");
    if (separator > 0) {
      const key = token.slice(0, separator).trim();
      const value = token.slice(separator + 1).trim();
      options[key] = [...(options[key] || []), value];
    } else positional.push(token.trim());
  });
  return { options, positional };
}

function parseProxy(value: string): ProxyDraft {
  const tokens = tokenize(value);
  const method = (tokens.shift() || "http").toLowerCase();
  const parsed = parseKeyValueTokens(tokens);
  const specs = PROXY_METHOD_SPECS[method]?.positional || [];
  const options = { ...parsed.options };
  const positional = specs.map((spec, index) => {
    const positionalValue = parsed.positional[index];
    const keyedValue = options[spec.key]?.[0];
    if (keyedValue !== undefined) delete options[spec.key];
    return positionalValue ?? keyedValue ?? "";
  });
  return { method, positional, extras: parsed.positional.slice(specs.length), options };
}

function serializeProxy(draft: ProxyDraft) {
  const positionalTokens = draft.positional.concat(draft.extras).filter((value) => value !== "").map(formatToken);
  const optionTokens = Object.entries(draft.options).flatMap(([key, values]) => values.map((value) => key + "=" + formatToken(value)));
  return [draft.method].concat(positionalTokens, optionTokens).join(", ");
}

function parseGroup(value: string): GroupDraft {
  const tokens = tokenize(value);
  const method = (tokens.shift() || "select").toLowerCase();
  const parsed = parseKeyValueTokens(tokens);
  return { method, members: parsed.positional, options: parsed.options };
}

function serializeGroup(draft: GroupDraft) {
  const memberTokens = draft.members.filter(Boolean).map(formatToken);
  const optionTokens = Object.entries(draft.options).flatMap(([key, values]) => values.map((value) => key + "=" + formatToken(value)));
  return [draft.method].concat(memberTokens, optionTokens).join(", ");
}

function optionDisplayValue(options: Record<string, string[]>, spec: ParamSpec, fallback = "") {
  const values = options[spec.key];
  if (!values?.length) return fallback;
  return spec.kind === "textarea" || values.length > 1 ? values.join("\n") : values[0];
}

function optionSpecsWithExtras(specs: ParamSpec[], options: Record<string, string[]>) {
  const known = new Set(specs.map((spec) => spec.key));
  const extras = Object.keys(options).filter((key) => !known.has(key)).map((key) => ({ key, zh: key, en: key, kind: options[key].length > 1 ? "textarea" as ParamKind : "input" as ParamKind }));
  return specs.concat(extras);
}

function setOptionValue(options: Record<string, string[]>, spec: ParamSpec, value: string) {
  const nextValues = spec.kind === "textarea" ? value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) : value ? [value] : [];
  return { ...options, [spec.key]: nextValues };
}

function parseRule(value: string) {
  const tokens = tokenize(value);
  return { method: (tokens.shift() || "DOMAIN-SUFFIX").toUpperCase(), args: tokens };
}

function serializeRule(draft: ReturnType<typeof parseRule>) {
  return [draft.method].concat(draft.args.map(formatToken)).join(",");
}

function parseBoolean(value?: string) { return value?.toLowerCase() === "true"; }
function isBoolean(value?: string) { return value?.toLowerCase() === "true" || value?.toLowerCase() === "false"; }
function lineCount(section: ConfigSection) { return section.lines.filter((line) => line.kind === "entry" || line.kind === "raw").length; }
function sectionLabel(name: string, language: Language) { const meta = SECTION_META[name]; return meta ? (language === "zh" ? meta.label : meta.labelEn) : name; }
function localized(spec: { zh: string; en: string }, language: Language) { return language === "zh" ? spec.zh : spec.en; }
export default function Home() {
  const [language, setLanguage] = useState<Language>("zh");
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => createWorkspaceState(parseConfig(DEFAULT_CONFIG)));
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [expandedGroupRows, setExpandedGroupRows] = useState<Record<string, boolean>>({});
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => { window.document.documentElement.lang = language === "zh" ? "zh-CN" : "en"; }, [language]);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(""), 3000); return () => window.clearTimeout(timer); }, [notice]);
  useEffect(() => {
    const saved = parseWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY));
    const frame = window.requestAnimationFrame(() => {
      if (saved) setWorkspace({ ...saved, files: saved.files.map((file) => ({ ...file, config: normalizeConfigReferences(file.config) })) });
      setWorkspaceReady(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!workspaceReady) return;
    try { window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace)); } catch { /* Keep editing available even when browser storage is full. */ }
  }, [workspace, workspaceReady]);
  const text = (zh: string, en: string) => language === "zh" ? zh : en;
  const activeFile = workspace.files.find((file) => file.id === workspace.activeFileId) || workspace.files[0];
  const config = activeFile.config;
  const activeSection = activeFile.activeSection;
  const validationIssues = useMemo(() => validateConfigOutput(config), [config]);
  const issuesByRow = useMemo(() => validationIssues.reduce((all, issue) => {
    const key = issueKey(issue.section, issue.lineIndex);
    all.set(key, [...(all.get(key) || []), issue]);
    return all;
  }, new Map<string, ConfigIssue[]>()), [validationIssues]);
  const visibleSections = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return config.sections.filter((section) => !normalized || section.name.toLowerCase().includes(normalized) || section.lines.some((line) => (String(line.key || "") + " " + String(line.value || "") + " " + line.raw).toLowerCase().includes(normalized)));
  }, [config, query]);
  const currentSection = config.sections.find((section) => section.name === activeSection) || config.sections[0];

  function setConfig(next: ConfigDocument | ((current: ConfigDocument) => ConfigDocument)) {
    setWorkspace((current) => ({ ...current, files: current.files.map((file) => {
      if (file.id !== current.activeFileId) return file;
      const updated = typeof next === "function" ? next(file.config) : next;
      return { ...file, config: normalizeConfigReferences(updated) };
    }) }));
  }
  function setActiveSection(sectionName: string) {
    setWorkspace((current) => ({ ...current, files: current.files.map((file) => file.id !== current.activeFileId ? file : ({ ...file, activeSection: sectionName })) }));
  }
  function selectWorkspaceFile(fileId: string) {
    setWorkspace((current) => current.files.some((file) => file.id === fileId) ? { ...current, activeFileId: fileId } : current);
    setFileMenuOpen(false);
    setQuery("");
  }
  function deleteWorkspaceFile(fileId: string) {
    setWorkspace((current) => {
      if (current.files.length === 1) return current;
      const files = current.files.filter((file) => file.id !== fileId);
      return { activeFileId: current.activeFileId === fileId ? files[0].id : current.activeFileId, files };
    });
  }
  function issuesForRow(sectionName: string, lineIndex: number) { return issuesByRow.get(issueKey(sectionName, lineIndex)) || []; }
  function rowAnchorId(sectionName: string, lineIndex: number) { return `config-row-${sectionName.replaceAll(/[^a-zA-Z0-9]/g, "-")}-${lineIndex}`; }
  function navigateToIssue(issue: ConfigIssue) {
    setQuery("");
    setActiveSection(issue.section);
    window.requestAnimationFrame(() => window.document.getElementById(rowAnchorId(issue.section, issue.lineIndex))?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }
  function renderIssueBadge(issues: ConfigIssue[]) {
    if (!issues.length) return null;
    return <span className="row-issue-badge" title={issues.map((issue) => language === "zh" ? issue.zh : issue.en)} aria-label={text("配置错误", "Configuration error")}>!</span>;
  }

  function updateLine(sectionName: string, lineIndex: number, patch: Partial<ConfigLine>) {
    setConfig((current) => ({ ...current, sections: current.sections.map((section) => section.name !== sectionName ? section : ({ ...section, lines: section.lines.map((line, index) => index === lineIndex ? { ...line, ...patch } : line) })) }));
  }
  function deleteLine(sectionName: string, lineIndex: number) {
    setConfig((current) => ({ ...current, sections: current.sections.map((section) => section.name !== sectionName ? section : ({ ...section, lines: section.lines.filter((_, index) => index !== lineIndex) })) }));
  }
  function addLine(sectionName: string) {
    const line: ConfigLine = sectionName === "Proxy" ? { kind: "entry", raw: "", key: "New Proxy", value: "https, example.com, 443" } : sectionName === "Proxy Group" ? { kind: "entry", raw: "", key: "New Group", value: "select, DIRECT" } : sectionName === "Rule" ? { kind: "raw", raw: "DOMAIN-SUFFIX,example.com,DIRECT" } : { kind: "entry", raw: "", key: "new-option", value: "" };
    setConfig((current) => ({ ...current, sections: current.sections.map((section) => section.name !== sectionName ? section : ({ ...section, lines: [...section.lines, line] })) }));
    setNotice(text("已添加一行，可直接编辑名称与参数", "A row was added; edit its name and parameters"));
  }
  function createSection() {
    const name = window.prompt(text("输入新的 Surge 区块名称", "Enter a new Surge section name"));
    if (!name?.trim() || config.sections.some((section) => section.name === name.trim())) return;
    const nextName = name.trim();
    setConfig((current) => ({ ...current, sections: [...current.sections, { name: nextName, lines: [] }] }));
    setActiveSection(nextName);
  }
  function loadBase() { setConfig(parseConfig(DEFAULT_CONFIG)); setActiveSection("General"); setNotice(text("已载入安全的基础配置，不含个人节点凭据", "Safe starter config loaded without personal credentials")); }
  function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    file.text().then((contents) => {
      const parsed = normalizeConfigReferences(parseConfig(contents, file.name));
      const nextFile = createWorkspaceFile(parsed);
      setWorkspace((current) => ({ activeFileId: nextFile.id, files: [...current.files, nextFile] }));
      setFileMenuOpen(false);
      setNotice(text("已解析 " + file.name + "，内容只在本机浏览器处理", file.name + " parsed locally in your browser"));
    });
    event.target.value = "";
  }
  function exportConfig() {
    const blob = new Blob([serializeConfig(config)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = config.sourceName.replace(/\.[^.]+$/, "") + "-edited.conf";
    anchor.click();
    URL.revokeObjectURL(url);
    setNotice(text("配置已导出", "Configuration exported"));
  }
  function copyConfig() { navigator.clipboard?.writeText(serializeConfig(config)); setNotice(text("配置文本已复制", "Configuration copied")); }
  function addSkkRuleset(path: string) {
    const url = `https://ruleset.skk.moe/List/${path}`;
    const line: ConfigLine = { kind: "raw", raw: `RULE-SET,${url},` };
    setConfig((current) => {
      const exists = current.sections.some((section) => section.name === "Rule");
      return exists
        ? { ...current, sections: current.sections.map((section) => section.name === "Rule" ? { ...section, lines: [...section.lines, line] } : section) }
        : { ...current, sections: [...current.sections, { name: "Rule", lines: [line] }] };
    });
    setActiveSection("Rule");
    setNotice(text("已添加 SKK ruleset，请手动选择策略", "SKK ruleset added; choose its policy manually"));
  }

  function renderToggle(value: string, onChange: (next: string) => void, label: string) {
    const enabled = parseBoolean(value);
    return <button className={"toggle " + (enabled ? "on" : "")} onClick={() => onChange(enabled ? "false" : "true")} aria-label={label + ": " + value}><span className="toggle-value">{enabled ? text("是", "Yes") : text("否", "No")}</span><span className="toggle-switch" aria-hidden="true"><i /></span></button>;
  }
  function renderParamControl(spec: ParamSpec, value: string, onChange: (next: string) => void, label: string) {
    if (spec.kind === "toggle" || isBoolean(value)) return renderToggle(value || "false", onChange, label);
    if (spec.kind === "select") {
      const options = [...(spec.options || []), ...(value && !(spec.options || []).includes(value) ? [value] : [])];
      const binary = options.includes("0") && options.includes("1");
      return <select value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>{options.map((option) => <option key={option || "empty"} value={option}>{option === "" ? text("请选择策略", "Choose policy") : binary ? (option === "1" ? text("是", "Yes") : text("否", "No")) : option}</option>)}</select>;
    }
    if (spec.kind === "textarea") return <textarea value={value} onChange={(event) => onChange(event.target.value)} rows={2} aria-label={label} />;
    return <input value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} />;
  }
  function renderStructuredParam(spec: ParamSpec, value: string, onChange: (next: string) => void) {
    const label = localized(spec, language);
    return <div className="structured-param" key={spec.key}><label>{label}<small>{spec.key}</small></label><div>{renderParamControl(spec, value, onChange, label)}</div></div>;
  }

  function renderProxyRow(section: ConfigSection, line: ConfigLine, index: number) {
    const draft = parseProxy(line.value || "");
    const methodSpec = PROXY_METHOD_SPECS[draft.method] || { zh: draft.method, en: draft.method, positional: [], options: [] };
    const positional = methodSpec.positional || [];
    const options = optionSpecsWithExtras(methodSpec.options || [], draft.options);
    const methodOptions = PROXY_METHODS.includes(draft.method) ? PROXY_METHODS : PROXY_METHODS.concat(draft.method);
    const setDraft = (next: ProxyDraft) => updateLine(section.name, index, { value: serializeProxy(next) });
    const issues = issuesForRow(section.name, index);
    return <div id={rowAnchorId(section.name, index)} className={"structured-row " + (issues.length ? "validation-error" : "")} key={section.name + "-" + index}>{renderIssueBadge(issues)}<div className="structured-name"><input value={line.key || ""} onChange={(event) => updateLine(section.name, index, { key: event.target.value })} aria-label={text("代理节点名称", "Proxy name")} /><small>{text("节点名称", "Node name")}</small></div><div className="structured-body"><div className="method-line"><label>{text("代理方式", "Proxy method")}</label><select value={draft.method} onChange={(event) => setDraft(parseProxy(event.target.value))}>{methodOptions.map((method) => <option key={method} value={method}>{PROXY_METHOD_SPECS[method] ? localized(PROXY_METHOD_SPECS[method], language) : method}</option>)}</select></div><div className="param-grid">{positional.map((spec, position) => renderStructuredParam(spec, draft.positional[position] || "", (next) => { const nextPositional = [...draft.positional]; nextPositional[position] = next; setDraft({ ...draft, positional: nextPositional }); }))}{options.map((spec) => renderStructuredParam(spec, optionDisplayValue(draft.options, spec, spec.kind === "toggle" ? "false" : ""), (next) => setDraft({ ...draft, options: setOptionValue(draft.options, spec, next) })))}<div className="structured-param structured-extra"><label>{text("高级位置参数", "Advanced positional parameters")}<small>{text("保留未识别的无键参数，逗号分隔", "Unrecognized positional parameters, comma separated")}</small></label><textarea value={draft.extras.join(", ")} onChange={(event) => setDraft({ ...draft, extras: tokenize(event.target.value) })} rows={2} /></div></div></div><button className="row-delete" onClick={() => deleteLine(section.name, index)} aria-label={text("删除代理节点", "Delete proxy")}>×</button></div>;
  }

  function renderGroupRow(section: ConfigSection, line: ConfigLine, index: number) {
    const draft = parseGroup(line.value || "");
    const specs = optionSpecsWithExtras(GROUP_OPTION_SPECS[draft.method] || [], draft.options);
    const methodOptions = GROUP_METHODS.includes(draft.method) ? GROUP_METHODS : GROUP_METHODS.concat(draft.method);
    const rowKey = section.name + "-" + index;
    const expanded = Boolean(expandedGroupRows[rowKey]);
    const availableMembers = Array.from(new Set(policyTargets(config, line.key).concat(draft.members)));
    const setDraft = (next: GroupDraft) => updateLine(section.name, index, { value: serializeGroup(next) });
    const toggleMember = (member: string) => setDraft({ ...draft, members: draft.members.includes(member) ? draft.members.filter((item) => item !== member) : draft.members.concat(member) });
    const issues = issuesForRow(section.name, index);
    return <div id={rowAnchorId(section.name, index)} className={"structured-row " + (issues.length ? "validation-error" : "")} key={rowKey}>{renderIssueBadge(issues)}<div className="structured-name"><input value={line.key || ""} onChange={(event) => updateLine(section.name, index, { key: event.target.value })} aria-label={text("策略组名称", "Proxy group name")} /><small>{text("策略组名称", "Group name")}</small></div><div className="structured-body"><div className="method-line"><label>{text("筛选方式", "Group method")}</label><select value={draft.method} onChange={(event) => setDraft({ ...parseGroup(event.target.value), members: draft.members })}>{methodOptions.map((method) => <option key={method} value={method}>{GROUP_METHOD_LABELS[method] ? localized(GROUP_METHOD_LABELS[method], language) : method}</option>)}</select></div><div className="param-grid"><div className="structured-param structured-members"><label>{text("成员节点 / 策略组", "Members / groups")}<small>{text("点击选择，导出时按当前顺序写入", "Click to select; export preserves the current order")}</small></label><div className={"member-picker-shell " + (availableMembers.length > 9 ? "collapsible " : "") + (expanded ? "expanded" : "")}><div className="member-picker" role="group" aria-label={text("可用成员", "Available members")}>{availableMembers.map((member) => <button type="button" className={"member-option " + (draft.members.includes(member) ? "selected" : "")} key={member} onClick={() => toggleMember(member)} aria-pressed={draft.members.includes(member)}>{member}</button>)}</div>{availableMembers.length > 9 && <button type="button" className="member-picker-expand" onClick={() => setExpandedGroupRows((current) => ({ ...current, [rowKey]: !current[rowKey] }))}>{expanded ? text("收起", "Collapse") : text("展开全部", "Expand all")}</button>}</div></div>{specs.map((spec) => renderStructuredParam(spec, optionDisplayValue(draft.options, spec, spec.kind === "toggle" ? "false" : spec.options?.[0] || ""), (next) => setDraft({ ...draft, options: setOptionValue(draft.options, spec, next) })))}</div></div><button className="row-delete" onClick={() => deleteLine(section.name, index)} aria-label={text("删除策略组", "Delete proxy group")}>×</button></div>;
  }

  function renderRuleRow(section: ConfigSection, line: ConfigLine, index: number) {
    const draft = parseRule(line.raw);
    const specs = RULE_SPECS[draft.method] || [{ key: "parameters", zh: "参数", en: "Parameters", kind: "textarea" as ParamKind }];
    const setDraft = (next: ReturnType<typeof parseRule>) => updateLine(section.name, index, { raw: serializeRule(next) });
    const policies = policyTargets(config);
    const methodOptions = RULE_METHODS.includes(draft.method) ? RULE_METHODS : RULE_METHODS.concat(draft.method);
    const issues = issuesForRow(section.name, index);
    return <div id={rowAnchorId(section.name, index)} className={"structured-row rule-row " + (issues.length ? "validation-error" : "")} key={section.name + "-" + index}>{renderIssueBadge(issues)}<div className="structured-name"><select value={draft.method} onChange={(event) => setDraft({ ...parseRule(event.target.value), args: draft.args })} aria-label={text("分流方式", "Rule method")}>{methodOptions.map((method) => <option key={method} value={method}>{method}</option>)}</select><small>{text("分流方式", "Routing method")}</small></div><div className="structured-body"><div className="method-line"><label>{text("分流方式", "Routing method")}</label><strong>{draft.method}</strong></div><div className="param-grid">{specs.map((spec, position) => { const fieldSpec = spec.key === "policy" ? { ...spec, kind: "select" as ParamKind, options: ["", ...policies] } : spec; const value = draft.args[position] || ""; return renderStructuredParam(fieldSpec, value, (next) => { const args = [...draft.args]; args[position] = next; setDraft({ ...draft, args }); }); })}{draft.args.length > specs.length && <div className="structured-param structured-extra"><label>{text("其他参数", "Other parameters")}<small>{text("保留额外规则参数", "Preserve extra rule parameters")}</small></label><textarea value={draft.args.slice(specs.length).join(", ")} onChange={(event) => setDraft({ ...draft, args: draft.args.slice(0, specs.length).concat(tokenize(event.target.value)) })} rows={2} /></div>}</div></div><button className="row-delete" onClick={() => deleteLine(section.name, index)} aria-label={text("删除分流规则", "Delete rule")}>×</button></div>;
  }

  function renderGenericRow(section: ConfigSection, line: ConfigLine, index: number) {
    const label = line.key || text("原始行", "Raw line");
    const value = line.kind === "entry" ? line.value || "" : line.raw;
    const long = value.length > 72 || ["dns-server", "encrypted-dns-server", "skip-proxy", "policy-path"].includes(line.key || "");
    const issues = issuesForRow(section.name, index);
    return <div id={rowAnchorId(section.name, index)} className={"field-row " + (line.kind === "raw" ? "raw-row " : "") + (issues.length ? "validation-error" : "")} key={section.name + "-" + index}>{renderIssueBadge(issues)}<div className="field-label">{line.kind === "entry" ? <input className="field-name-input" value={line.key || ""} onChange={(event) => updateLine(section.name, index, { key: event.target.value })} aria-label={text("选项名称", "Option name")} /> : <span>{label}</span>}<small>{line.kind === "entry" ? (line.key || "option") : text("整行编辑", "Full line")}</small></div><div className="field-control">{line.kind === "entry" && isBoolean(value) ? renderToggle(value, (next) => updateLine(section.name, index, { value: next }), label) : line.kind === "entry" && GENERAL_SELECT_FIELDS[line.key || ""] ? <select value={value} onChange={(event) => updateLine(section.name, index, { value: event.target.value })} aria-label={label}>{GENERAL_SELECT_FIELDS[line.key || ""].map((option) => <option key={option} value={option}>{option}</option>)}</select> : long ? <textarea value={value} onChange={(event) => updateLine(section.name, index, line.kind === "raw" ? { raw: event.target.value } : { value: event.target.value })} rows={2} aria-label={label} /> : <input value={value} onChange={(event) => updateLine(section.name, index, line.kind === "raw" ? { raw: event.target.value } : { value: event.target.value })} aria-label={label} />}</div><button className="row-delete field-delete" onClick={() => deleteLine(section.name, index)} aria-label={text("删除选项", "Delete option")}>×</button></div>;
  }

  function renderEditor(section: ConfigSection) {
    const meta = SECTION_META[section.name];
    const editableLines = section.lines.map((line, index) => ({ line, index })).filter(({ line }) => (line.kind === "entry" || line.kind === "raw") && !(line.kind === "raw" && isCommentLine(line.raw)));
    const structured = section.name === "Proxy" || section.name === "Proxy Group" || section.name === "Rule";
    const sectionIssues = validationIssues.filter((issue) => issue.section === section.name);
    return <section className="editor-layout"><div className="editor-main"><div className="editor-title-row"><div className="editor-heading"><div><p className="section-overline">{section.name.toUpperCase()}</p><h1>{sectionLabel(section.name, language)}</h1></div></div><div className="editor-title-actions"><span className="item-count">{editableLines.length} {text("项", "items")}</span>{structured && <><button className="row-action" onClick={() => addLine(section.name)} aria-label={text("添加一行", "Add row")}>＋</button><button className="row-action" onClick={() => { const last = editableLines[editableLines.length - 1]; if (last) deleteLine(section.name, last.index); }} aria-label={text("删除最后一行", "Delete last row")}>−</button></>}</div></div><p className="editor-description">{language === "zh" ? (meta?.description || "编辑此区块并保留未识别的 Surge 语法。") : (meta?.descriptionEn || "Edit this section while keeping unrecognized Surge syntax intact.")}</p>{sectionIssues.length > 0 && <div className="validation-callout"><span className="callout-mark">!</span><div><strong>{text("发现配置问题", "Configuration issues found")}</strong><div className="validation-links">{sectionIssues.map((issue) => <button key={issueKey(issue.section, issue.lineIndex) + issue.en} onClick={() => navigateToIssue(issue)}>{language === "zh" ? issue.zh : issue.en}</button>)}</div></div></div>}{section.name === "Rule" && <><div className="callout"><span className="callout-mark">↳</span><span>{text("左侧选择分流方式，右侧编辑该方式的参数；导出时仍会输出标准原始规则行。", "Choose a routing method on the left and edit its parameters; export still uses standard raw rule lines.")}</span></div><div className="ruleset-quick-add"><div><span>{text("SKK Ruleset", "SKK Rulesets")}</span><small>{text("添加后不预设策略，请在条目中自行选择。", "No policy is preselected; choose one in the added rule.")}</small></div><div className="ruleset-options">{SKK_RULESETS.map((ruleset) => <button key={ruleset.path} onClick={() => addSkkRuleset(ruleset.path)}>{language === "zh" ? ruleset.label : ruleset.labelEn}</button>)}</div></div></>}{section.name === "MITM" && <div className="warning-callout"><span className="callout-mark">!</span><span>{text("MITM 涉及证书与 HTTPS 解密，只在明确需要时启用。", "MITM involves certificates and HTTPS decryption; enable it only when needed.")}</span></div>}<div className={"field-list " + (structured ? "structured-list" : "")}>{editableLines.length === 0 && <div className="empty-state"><div className="empty-symbol">∅</div><h3>{text("这个区块还没有可编辑项", "No editable items yet")}</h3></div>}{editableLines.map(({ line, index }) => section.name === "Proxy" ? renderProxyRow(section, line, index) : section.name === "Proxy Group" ? renderGroupRow(section, line, index) : section.name === "Rule" ? renderRuleRow(section, line, index) : renderGenericRow(section, line, index))}{!structured && <div className="field-row raw-row add-option-row"><button className="add-option" onClick={() => addLine(section.name)}>＋ {text("添加选项", "Add option")}</button></div>}</div></div><aside className="editor-side"><div className="side-card raw-preview-card"><div className="side-card-title"><span>{text("配置文件预览", "Config preview")}</span></div><div className="preview-code"><pre>{serializeConfig({ sections: [section], sourceName: "" })}</pre><button className="preview-copy" onClick={copyConfig} aria-label={text("复制配置", "Copy configuration")}><span className="preview-copy-glyph" aria-hidden="true">⧉</span><span className="preview-copy-label">{text("复制", "Copy")}</span></button></div></div></aside></section>;
  }

  return <main className="app-shell"><input ref={uploadRef} type="file" accept=".conf,.txt,text/plain" className="visually-hidden" onChange={handleUpload} /><header className="topbar"><div className="brand"><div><strong>Surge Studio</strong><small>{text("配置编辑器", "CONFIG EDITOR")}</small></div></div><div className="topbar-actions"><div className="language-switch" role="group" aria-label="Language"><button className={language === "zh" ? "active" : ""} onClick={() => setLanguage("zh")}>中</button><button className={language === "en" ? "active" : ""} onClick={() => setLanguage("en")}>EN</button></div><button className="top-action top-action-primary" onClick={exportConfig}>↓ <span>{text("下载配置文件", "Download config")}</span></button></div></header><div className="workspace"><aside className="sidebar"><div className="sidebar-top"><div className="workspace-label">{text("配置区块", "SECTIONS")}</div><button className="new-config" onClick={createSection} aria-label={text("添加区块", "Add section")}>＋</button></div><label className="search-box"><span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={text("搜索配置项", "Search config")} /><kbd>⌘ K</kbd></label><nav className="section-nav" aria-label={text("配置区块", "Config sections")}>{visibleSections.map((section) => <button className={"nav-item " + (activeSection === section.name ? "active" : "")} key={section.name} onClick={() => setActiveSection(section.name)}><span>{sectionLabel(section.name, language)}</span><em>{lineCount(section)}</em></button>)}</nav><div className="sidebar-bottom"><div className="sidebar-file-picker"><button className={"sidebar-file " + (fileMenuOpen ? "open" : "")} onClick={() => setFileMenuOpen((open) => !open)} aria-expanded={fileMenuOpen} aria-haspopup="listbox"><div><strong>{config.sourceName}</strong><small>{text("当前编辑中", "Editing now")}</small></div><span className="sidebar-file-caret" aria-hidden="true">⌃</span></button>{fileMenuOpen && <div className="file-menu" role="listbox" aria-label={text("已保存的配置文件", "Saved configuration files")}>{workspace.files.map((file) => <div className={"file-menu-row " + (file.id === activeFile.id ? "active" : "")} key={file.id}><button className="file-menu-name" role="option" aria-selected={file.id === activeFile.id} onClick={() => selectWorkspaceFile(file.id)} title={file.config.sourceName}>{file.config.sourceName}</button>{file.id === activeFile.id ? <button className="file-menu-action file-menu-download" onClick={exportConfig} aria-label={text("下载当前配置文件", "Download current configuration")}>↓</button> : <button className="file-menu-action file-menu-delete" onClick={() => deleteWorkspaceFile(file.id)} aria-label={text("删除配置文件", "Delete configuration file")}>×</button>}</div>)}</div>}</div><button className="sidebar-upload" onClick={() => uploadRef.current?.click()}>↥ <span>{text("上传配置文件", "Upload config")}</span></button><button className="sidebar-reset" onClick={loadBase}>{text("重置为基础配置", "Reset baseline")}</button></div></aside><section className="content-area"><div className="content-scroll">{currentSection ? renderEditor(currentSection) : <div className="empty-state"><h3>{text("没有可编辑的区块", "No editable sections")}</h3></div>}</div><footer className="content-footer"><span>{text("上传、解析与导出均在本机浏览器完成", "Upload, parsing and export happen in this browser")}</span><span><a href="https://manual.nssurge.com/" target="_blank" rel="noreferrer">{text("Surge 手册", "Surge manual")}</a></span></footer></section></div>{validationIssues.length > 0 && <button className="validation-toast" onClick={() => navigateToIssue(validationIssues[0])}><span>!</span>{text(`发现 ${validationIssues.length} 个配置问题，点击定位`, `${validationIssues.length} configuration issue(s) found — click to locate`)}</button>}{notice && <div className="toast"><span>✓</span>{notice}</div>}</main>;
}
