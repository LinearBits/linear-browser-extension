import { REVIEW_TEMPLATES } from './reviewTemplates';
import { SHORT_TEMPLATES } from './shortTemplates';
import { SHOW_TEMPLATES } from './showTemplates';
import { TALK_TEMPLATES } from './talkTemplates';
import { TEACH_TEMPLATES } from './teachTemplates';
import type { ScriptGroup, ScriptTemplate } from './types';

export const SCRIPT_TEMPLATES: readonly ScriptTemplate[] = [
  ...TEACH_TEMPLATES,
  ...REVIEW_TEMPLATES,
  ...SHOW_TEMPLATES,
  ...TALK_TEMPLATES,
  ...SHORT_TEMPLATES,
];

export const SCRIPT_GROUPS: ReadonlyArray<{ id: ScriptGroup; label: string }> = [
  { id: 'teach', label: 'Teach' },
  { id: 'show', label: 'Show' },
  { id: 'talk', label: 'Talk' },
  { id: 'short', label: 'Short clips' },
];
