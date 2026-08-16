import type { ConfigDocument } from "./config";

export type WorkspaceFile = {
  id: string;
  config: ConfigDocument;
  activeSection: string;
};

export type WorkspaceState = {
  activeFileId: string;
  files: WorkspaceFile[];
};

export const WORKSPACE_STORAGE_KEY = "surge-studio.workspace.v1";

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `config-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createWorkspaceFile(config: ConfigDocument, activeSection = config.sections[0]?.name || "General"): WorkspaceFile {
  return { id: createId(), config, activeSection };
}

export function createWorkspaceState(config: ConfigDocument): WorkspaceState {
  const file = createWorkspaceFile(config);
  return { activeFileId: file.id, files: [file] };
}

export function parseWorkspaceState(value: string | null): WorkspaceState | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<WorkspaceState>;
    if (!Array.isArray(parsed.files) || typeof parsed.activeFileId !== "string") return null;
    const files = parsed.files.filter((file): file is WorkspaceFile => Boolean(
      file
      && typeof file.id === "string"
      && typeof file.activeSection === "string"
      && file.config
      && typeof file.config.sourceName === "string"
      && Array.isArray(file.config.sections)
    ));
    if (!files.length) return null;
    const activeFileId = files.some((file) => file.id === parsed.activeFileId) ? parsed.activeFileId : files[0].id;
    return { activeFileId, files };
  } catch {
    return null;
  }
}
