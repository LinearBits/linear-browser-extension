export interface ViteAliasEntry {
  find: string | RegExp;
  replacement: string;
}

export function resolveRecordingToolsDir(environment?: NodeJS.ProcessEnv): string;
export function recordingToolsViteAliases(environment?: NodeJS.ProcessEnv): ViteAliasEntry[];
