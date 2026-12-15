export interface Block {
  id: string;
  type: string;
  content: string;
  props?: Record<string, unknown>;
  [k: string]: unknown;
}

export const BLOCK_TYPES = {
  PARAGRAPH: 'paragraph',
  HEADING_1: 'heading-1',
  HEADING_2: 'heading-2',
  HEADING_3: 'heading-3',
  BULLET_LIST: 'bullet-list',
  NUMBERED_LIST: 'numbered-list',
  CHECK_LIST: 'check-list',
  TOGGLE: 'toggle',
  IMAGE: 'image',
  VIDEO: 'video',
  AUDIO: 'audio',
  FILE: 'file',
  QUOTE: 'quote',
  CODE: 'code',
  CALLOUT: 'callout',
  DIVIDER: 'divider',
  TABLE: 'table',
  MATH: 'math',
  MERMAID: 'mermaid',
  BOOKMARK: 'bookmark',
  COLUMNS: 'columns',
  PROGRESS: 'progress',
  METRICS: 'metrics',
  STATS: 'stats',
  BUTTON: 'button',
  ACCORDION: 'accordion',
  TABS: 'tabs',
  STEPS: 'steps',
  SIMULATOR: 'article-simulator',
  EMBED: 'embed',
  PDF: 'pdf',
  SOCIAL_EMBED: 'social-embed',
  MAP: 'map',
  CARD: 'card',
  BANNER: 'banner',
  TIMELINE: 'timeline',
  GALLERY: 'gallery',
  TESTIMONIAL: 'testimonial',
  RATING: 'rating',
  COMPARISON: 'comparison',
  KANBAN: 'kanban',
  DATABASE: 'database',
  HIGHLIGHT: 'highlight',
  AVATAR_GROUP: 'avatar-group',
} as const;

export const generateBlockId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `block-${crypto.randomUUID()}`;
  }
  return `block-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
};

export const createBlock = (
  type: string = BLOCK_TYPES.PARAGRAPH,
  content = '',
  props: Record<string, unknown> = {},
): Block => ({
  id: generateBlockId(),
  type,
  content,
  props,
});
