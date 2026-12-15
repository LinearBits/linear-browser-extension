export interface CustomFieldRule {
  id?: string;
  selector: string;
  role: string;
  strategy?: 'text' | 'select' | 'radio' | 'contenteditable';
  label?: string;
  host?: string;
}

export interface AutofillVault {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  address?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  salaryExpectation?: string;
  workAuthorized?: boolean | null;
  needsSponsorship?: boolean | null;
  willingToRelocate?: boolean | null;
  gender?: string;
  veteranStatus?: string;
  disabilityStatus?: string;
  answers?: Array<{ question: string; answer: string }>;
  /** Custom user CSS selector → vault role overrides stored locally in the extension. */
  customFieldRules?: CustomFieldRule[];
  /** Dry-run mode: compute matching fields and preview diffs without mutating DOM inputs. */
  dryRun?: boolean;
  /** Return `{ count, provider, support, preview }` instead of a plain number. */
  returnPreview?: boolean;
  /** Restrict autofill to the specified field keys from a dry-run preview. */
  selectedFieldKeys?: string[];
  /** AI Apply only: CSS selector of the application container the runner already identified. */
  scopeSelector?: string;
}

export interface AutofillPreviewItem {
  key: string;
  role: string;
  label: string;
  selector: string | null;
  strategy: 'text' | 'select' | 'radio' | 'file' | 'contenteditable';
  currentValue: string;
  nextValue: string;
}

/** Declared coverage level per provider. */
export type SupportLevel = 'full' | 'core' | 'best-effort';

/** Outcome of a single mapped-or-generic field during a fill pass. */
export type FieldStatus =
  | 'filled'
  | 'skipped' // field found but already had a value
  | 'not-found' // mapped selector resolved to nothing
  | 'consent' // consent-bearing field, left for the user by policy
  | 'attach' // file input found; user must attach manually
  | 'no-value' // no vault value for this role
  | 'unmatched'; // value existed but no option/answer matched

export interface FieldOutcome {
  role: string;
  selector: string | null;
  strategy: 'text' | 'select' | 'radio' | 'file' | 'contenteditable';
  required?: boolean;
  via: 'map' | 'generic' | 'answer';
  status: FieldStatus;
}

export interface FillReport {
  provider: string | null;
  support: SupportLevel | null;
  coverage: {
    mapped: number;
    resolved: number;
    filled: number;
    skipped: number;
    notFound: number;
    consent: number;
    attach: number;
    generic: number;
  };
  fields: FieldOutcome[];
}

/** Per-provider declared support level; the popup can say what will happen. */
export const PROVIDER_SUPPORT: Record<string, SupportLevel>;

/** Storage key for local-only per-provider coverage telemetry counters. */
export const COVERAGE_STORAGE_KEY: string;

/**
 * Fills empty, matching form fields from the vault; returns how many were filled.
 * `href` overrides the page URL for ATS detection (used by tests). Pass a plain
 * object as `report` to receive per-field outcomes without affecting the count.
 */
export function fillFormFromVault(
  vault: AutofillVault | null,
  href?: string,
  report?: Partial<FillReport>,
):
  | number
  | boolean
  | {
      count: number;
      provider: string | null;
      support: SupportLevel | null;
      preview: AutofillPreviewItem[];
    };

/**
 * Reverts all form fields modified by the most recent `fillFormFromVault` call
 * in the current frame and returns the number of restored fields.
 */
export function undoLastAutofill(): number;

/** Convenience wrapper around `fillFormFromVault` accepting options. */
export function autofillApplicationFields(
  vault: AutofillVault,
  options?: {
    href?: string;
    dryRun?: boolean;
    returnPreview?: boolean;
    selectedFieldKeys?: string[];
    customFieldRules?: CustomFieldRule[];
  },
): ReturnType<typeof fillFormFromVault>;
