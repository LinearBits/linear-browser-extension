export type ScriptGroup = 'teach' | 'show' | 'talk' | 'short';

export interface ScriptField {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  long?: boolean;
  optional?: boolean;
  defaultValue?: string;
  /** Ready answers. With `only`, the field takes nothing else. */
  options?: readonly string[];
  only?: boolean;
  /** Stays true from one video to the next, like who it is for. */
  remember?: boolean;
}

export type FieldNotes = Readonly<Record<string, Omit<ScriptField, 'key'>>>;

export interface ScriptPart {
  title: string;
  /** How much of the video it takes, next to the other parts. */
  share: number;
  /** Left out of a video shorter than this many seconds. */
  from?: number;
  /** Lines to read out, with cues in the script format. */
  say: readonly string[];
  /** The same part as an outline to speak from. */
  points: readonly string[];
}

export interface ScriptTemplate {
  id: string;
  group: ScriptGroup;
  title: string;
  about: string;
  /** Usual length in seconds. */
  length: number;
  fields: FieldNotes;
  /** What to call the script, when it is not the topic. */
  name?: string;
  /** Opening lines that suit this kind of video, before the general ones. */
  hooks?: readonly string[];
  parts: readonly ScriptPart[];
}

/** A script the creator saved to start from again. */
export interface OwnScriptTemplate {
  id: string;
  name: string;
  script: string;
  points?: string;
  /** The words each field took the place of, shown as its example. */
  examples?: Readonly<Record<string, string>>;
  updatedAt: string;
}

/** Words that became a field, with how each place had them, so they can be put back. */
export interface FieldSwap {
  words: string;
  name: string;
  script: readonly string[];
  points: readonly string[];
}

/** Edits to a template that were not saved, kept while the prompter is open. */
export interface TemplateDraft {
  name: string;
  script: string;
  points: string;
  swaps: readonly FieldSwap[];
}

/** A filled-in template, ready to become a script. */
export interface StartScript {
  script: string;
  points: string;
  title: string;
}
