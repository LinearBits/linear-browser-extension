import type { YouTubeScriptItem } from './types';

export interface CaptureScriptTransfer {
  schema: 1;
  title: string;
  transcript: string;
  metadata?: {
    categoryId: YouTubeScriptItem['categoryId'];
    series: string;
    pattern: string;
    productionStatus: YouTubeScriptItem['productionStatus'];
    keyConcept: string;
    thumbnailIdea: string;
    youtubeDesc: string;
    tags: string[];
    visualCues: string[];
  };
  source: {
    origin: string;
    accountId: string;
    scriptId: string;
    versionId: string;
    versionLabel: string;
    updatedAt: string;
  };
}
