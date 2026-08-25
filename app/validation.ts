import { parseConfig, serializeConfig } from "./config.ts";
import type { ConfigDocument, ConfigLine } from "./config.ts";

export type ConfigIssue = {
  section: string;
  lineIndex: number;
  zh: string;
  en: string;
};

const BUILTIN_POLICY_TARGETS = ["DIRECT", "REJECT", "REJECT-TIN", "REJECT-DROP"];
const RULE_POLICY_INDEX: Record<string, number> = {
  DOMAIN: 1,
  "DOMAIN-SUFFIX": 1,
  "DOMAIN-KEYWORD": 1,
  "DOMAIN-WILDCARD": 1,
  "IP-CIDR": 1,
  "IP-CIDR6": 1,
  "IP-ASN": 1,
  GEOIP: 1,
  "RULE-SET": 1,
  "PROCESS-NAME": 1,
  "USER-AGENT": 1,
  "URL-REGEX": 1,
  AND: 1,
  OR: 1,
  NOT: 1,
  SCRIPT: 1,
  FINAL: 0,
  MATCH: 0,
};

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
  return /[\s,]/.test(trimmed) ? `"${trimmed.replaceAll("\"", "\\\"")}"` : trimmed;
}

function parseGroup(value: string) {
  const tokens = tokenize(value);
  const method = (tokens.shift() || "select").toLowerCase();
  const members: string[] = [];
  const options: Record<string, string[]> = {};
  tokens.forEach((token) => {
    const separator = token.indexOf("=");
    if (separator > 0) {
      const key = token.slice(0, separator).trim();
      const optionValue = token.slice(separator + 1).trim();
      options[key] = [...(options[key] || []), optionValue];
    } else members.push(token);
  });
  return { method, members, options };
}

function serializeGroup(draft: ReturnType<typeof parseGroup>) {
  const members = draft.members.filter(Boolean).map(formatToken);
  const options = Object.entries(draft.options).flatMap(([key, values]) => values.filter(Boolean).map((value) => `${key}=${formatToken(value)}`));
  return [draft.method].concat(members, options).join(", ");
}

function policyTargets(config: ConfigDocument) {
  const names = config.sections.flatMap((section) => {
    if (section.name !== "Proxy" && section.name !== "Proxy Group") return [];
    return section.lines.filter((line) => line.kind === "entry" && line.key?.trim()).map((line) => line.key!.trim());
  });
  return Array.from(new Set(BUILTIN_POLICY_TARGETS.concat(names)));
}

function ruleDraft(line: ConfigLine) {
  const tokens = tokenize(line.raw);
  return { method: (tokens.shift() || "").toUpperCase(), args: tokens };
}

function serializeRule(method: string, args: string[]) {
  return [method].concat(args.map(formatToken)).join(",");
}

export function issueKey(section: string, lineIndex: number) {
  return `${section}:${lineIndex}`;
}

export function normalizeConfigReferences(config: ConfigDocument): ConfigDocument {
  const validPolicies = new Set(policyTargets(config));
  return {
    ...config,
    sections: config.sections.map((section) => {
      if (section.name === "Proxy Group") {
        return {
          ...section,
          lines: section.lines.map((line) => {
            if (line.kind !== "entry") return line;
            const draft = parseGroup(line.value || "");
            const members = draft.members.filter((member) => validPolicies.has(member) && member !== line.key);
            const options = { ...draft.options };
            ["default", "cellular"].forEach((key) => {
              if (options[key]) options[key] = options[key].filter((value) => validPolicies.has(value) && value !== line.key);
            });
            const value = serializeGroup({ ...draft, members, options });
            return value === line.value ? line : { ...line, value };
          }),
        };
      }
      if (section.name === "Rule") {
        return {
          ...section,
          lines: section.lines.map((line) => {
            if (line.kind !== "raw") return line;
            const draft = ruleDraft(line);
            const policyIndex = RULE_POLICY_INDEX[draft.method];
            if (policyIndex === undefined || !draft.args[policyIndex] || validPolicies.has(draft.args[policyIndex])) return line;
            const args = [...draft.args];
            args[policyIndex] = "";
            return { ...line, raw: serializeRule(draft.method, args) };
          }),
        };
      }
      return section;
    }),
  };
}

export function validateConfig(config: ConfigDocument): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const validPolicies = new Set(policyTargets(config));
  const seenProxyNames = new Set<string>();
  const seenGroupNames = new Set<string>();
  const add = (section: string, lineIndex: number, zh: string, en: string) => issues.push({ section, lineIndex, zh, en });

  config.sections.forEach((section) => {
    section.lines.forEach((line, lineIndex) => {
      if (section.name === "Proxy" && line.kind === "entry") {
        const name = line.key?.trim() || "";
        if (!name) add(section.name, lineIndex, "代理节点名称不能为空", "Proxy name cannot be empty");
        else if (seenProxyNames.has(name)) add(section.name, lineIndex, `代理节点名称“${name}”重复`, `Duplicate proxy name “${name}”`);
        seenProxyNames.add(name);
      }
      if (section.name === "Proxy Group" && line.kind === "entry") {
        const name = line.key?.trim() || "";
        if (!name) add(section.name, lineIndex, "策略组名称不能为空", "Proxy group name cannot be empty");
        else if (seenGroupNames.has(name)) add(section.name, lineIndex, `策略组名称“${name}”重复`, `Duplicate proxy group name “${name}”`);
        seenGroupNames.add(name);
        const draft = parseGroup(line.value || "");
        if (!line.value?.trim()) add(section.name, lineIndex, "策略组方式不能为空", "Proxy group method cannot be empty");
        if (draft.members.some((member) => !validPolicies.has(member) || member === name)) add(section.name, lineIndex, "策略组包含不存在或自身引用的成员", "Proxy group contains an unavailable or self-referencing member");
      }
      if (section.name === "Rule" && line.kind === "raw") {
        const draft = ruleDraft(line);
        if (!draft.method) { add(section.name, lineIndex, "分流规则缺少分流方式", "Rule is missing a routing method"); return; }
        const policyIndex = RULE_POLICY_INDEX[draft.method];
        if (draft.method === "RULE-SET" && !draft.args[0]) add(section.name, lineIndex, "RULE-SET 缺少规则集地址", "RULE-SET is missing a ruleset address");
        if (policyIndex !== undefined) {
          const policy = draft.args[policyIndex];
          if (!policy) add(section.name, lineIndex, "分流规则尚未选择策略", "Rule has no selected policy");
          else if (!validPolicies.has(policy)) add(section.name, lineIndex, `分流规则引用了不存在的策略“${policy}”`, `Rule references unavailable policy “${policy}”`);
        }
      }
    });
  });
  return issues;
}

export function validateConfigOutput(config: ConfigDocument) {
  return validateConfig(parseConfig(serializeConfig(config), config.sourceName));
}
