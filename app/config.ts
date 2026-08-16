export type LineKind = "entry" | "comment" | "blank" | "raw";
export type ConfigLine = { kind: LineKind; raw: string; key?: string; value?: string };
export type ConfigSection = { name: string; lines: ConfigLine[] };
export type ConfigDocument = { sections: ConfigSection[]; sourceName: string };

export function isCommentLine(value: string) {
  return /^\s*(?:#|;|\/\/)/.test(value);
}

export function stripInlineComment(value: string) {
  let quote = "";
  let escaped = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (escaped) { escaped = false; continue; }
    if (char === "\\" && quote) { escaped = true; continue; }
    if ((char === "\"" || char === "'") && (!quote || quote === char)) {
      quote = quote ? "" : char;
      continue;
    }
    if (quote || (index > 0 && !/\s/.test(value[index - 1]))) continue;
    if (char === "#" || char === ";" || (char === "/" && value[index + 1] === "/")) return value.slice(0, index).trimEnd();
  }
  return value.trimEnd();
}

export function parseConfig(text: string, sourceName = "surge-baseline.conf"): ConfigDocument {
  const sections: ConfigSection[] = [];
  let active: ConfigSection = { name: "General", lines: [] };
  sections.push(active);
  text.replace(/\r\n?/g, "\n").split("\n").forEach((rawLine) => {
    const cleanLine = stripInlineComment(rawLine);
    const sectionMatch = cleanLine.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sectionMatch) {
      if (sections.length === 1 && active.name === "General" && active.lines.length === 0) active.name = sectionMatch[1].trim();
      else { active = { name: sectionMatch[1].trim(), lines: [] }; sections.push(active); }
      return;
    }
    if (!rawLine.trim()) { active.lines.push({ kind: "blank", raw: rawLine }); return; }
    if (!cleanLine.trim()) return;
    const entryMatch = cleanLine.match(/^\s*([^=]+?)\s*=\s*(.*)$/);
    if (entryMatch) { active.lines.push({ kind: "entry", raw: cleanLine, key: entryMatch[1].trim(), value: entryMatch[2].trim() }); return; }
    active.lines.push({ kind: "raw", raw: cleanLine });
  });
  return { sections, sourceName };
}

export function serializeConfig(config: ConfigDocument) {
  return config.sections.map((section) => {
    const body = section.lines
      .filter((line) => line.kind !== "comment")
      .map((line) => stripInlineComment(line.kind === "entry" ? String(line.key || "") + " = " + (line.value || "") : line.raw))
      .join("\n");
    return "[" + section.name + "]\n" + body;
  }).join("\n\n").replace(/\s+$/, "") + "\n";
}
