export type MuhasabaEntryMode = 'full_ai' | 'minimal';
export type MuhasabaReportStatus = 'draft' | 'evaluated' | 'minimal';
export type MuhasabaBranchState = 'scored' | 'unmentioned' | 'not_applicable';
export type MuhasabaProblemStatus = 'active' | 'improving' | 'worsened' | 'resolved';

export type MinimalPrayerChoice = 'done' | 'partial' | 'missed';
export type MinimalWorkChoice = 'done' | 'little' | 'no';
export type MinimalSelfControlChoice = 'clean' | 'struggled' | 'skip';

export interface MinimalCheckinPayload {
  prayers: MinimalPrayerChoice;
  workOrStudy: MinimalWorkChoice;
  selfControl?: MinimalSelfControlChoice;
}

export const CORE_PILLAR_STANDARD_SLUGS = ['worship', 'study', 'self_control'] as const;
export type CorePillarStandardSlug = (typeof CORE_PILLAR_STANDARD_SLUGS)[number];

export const MIN_DAY_CAP_PER_WEEK_DEFAULT = 2;

export const PROBLEM_STATUS_LABELS: Record<MuhasabaProblemStatus, string> = {
  active: 'مستمرة / بداية',
  improving: 'بتتحسن',
  worsened: 'اتصعّدت / تحتاج انتباه',
  resolved: 'تم تجاوزها ✓',
};

export interface MuhasabaBranchDTO {
  id: string;
  standardId: string;
  slug: string;
  title: string;
  description: string;
  sortOrder: number;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MuhasabaStandardDTO {
  id: string;
  slug: string;
  title: string;
  description: string;
  colorToken: string;
  sortOrder: number;
  isArchived: boolean;
  branches: MuhasabaBranchDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface MuhasabaSubProblemDTO {
  id: string;
  title: string;
  standardId: string | null;
  standardSlug?: string | null;
  standardTitle?: string | null;
  status: MuhasabaProblemStatus;
  progress: number;
  openedDate: string;
  resolvedDate: string | null;
  isArchived: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MuhasabaBranchScoreDTO {
  id: string;
  reportId: string;
  date: string;
  branchId: string;
  branchSlug?: string;
  branchTitle?: string;
  standardId?: string;
  standardSlug?: string;
  state: MuhasabaBranchState;
  score: number | null;
  note: string | null;
  aiQuestion: string | null;
}

export interface DailyMuhasabaReportDTO {
  id: string;
  date: string;
  entryMode: MuhasabaEntryMode;
  minimalCheckinJson: MinimalCheckinPayload | null;
  journalText: string;
  aiSummary: string | null;
  whatWorked: string | null;
  biggestExcuse: string | null;
  tomorrowAction: string | null;
  priorityStandardId: string | null;
  followUpQuestionsJson: string[];
  rawAiJson: Record<string, unknown> | null;
  status: MuhasabaReportStatus;
  branchScores: MuhasabaBranchScoreDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface DayEvaluationSummary {
  avgScore: number | null;
  pct: number | null;
  scoredBranchesCount: number;
  standardsCovered: number;
  passesCorePillarGate: boolean;
  isPassing: boolean;
}

export interface MuhasabaPromptInput {
  dateKey: string;
  journalText: string;
  standards: ReadonlyArray<{
    slug: string;
    title: string;
    description?: string;
    branches: ReadonlyArray<{
      slug: string;
      title: string;
      description?: string;
    }>;
  }>;
  habitsSnapshot: ReadonlyArray<string>;
  activeProblems: ReadonlyArray<{
    id: string;
    title: string;
    standardSlug: string | null;
    status: MuhasabaProblemStatus;
    progress: number;
  }>;
}

export interface ParsedMuhasabaBranchScore {
  slug: string;
  state: MuhasabaBranchState;
  score: number | null;
  note: string | null;
  question: string | null;
}

export interface ParsedMuhasabaSubProblemUpdate {
  id: string;
  title: string;
  standardSlug: string | null;
  status: MuhasabaProblemStatus;
  progress: number;
}

export interface ParsedMuhasabaAiResponse {
  summary: string;
  whatWorked: string;
  biggestExcuse: string;
  tomorrowAction: string;
  priorityStandardSlug: string | null;
  branches: ParsedMuhasabaBranchScore[];
  subProblems: ParsedMuhasabaSubProblemUpdate[];
  rawJson: Record<string, unknown>;
}

export interface LegacyRoadmapNodeInput {
  id?: unknown;
  title?: unknown;
  role?: unknown;
  status?: unknown;
  progress?: unknown;
  note?: unknown;
  createdDateKey?: unknown;
  updatedDateKey?: unknown;
}

export interface LegacySavedAiAnalysisInput {
  id?: unknown;
  dateKey?: unknown;
  savedAt?: unknown;
  summary?: unknown;
  biggestExcuse?: unknown;
  missedRoles?: unknown;
  tomorrowAction?: unknown;
}

export interface LegacyJournalEntryInput {
  id?: unknown;
  dateKey?: unknown;
  createdAt?: unknown;
  kind?: unknown;
  promptKey?: unknown;
  tag?: unknown;
  mood?: unknown;
  text?: unknown;
}

export interface LegacyImportPayload {
  roadmapNodes?: ReadonlyArray<LegacyRoadmapNodeInput | unknown>;
  journalDrafts?: Record<string, unknown>;
  aiAnalyses?: ReadonlyArray<LegacySavedAiAnalysisInput | unknown>;
  journalEntries?: ReadonlyArray<LegacyJournalEntryInput | unknown>;
}

export interface LegacyImportResult {
  importedProblems: number;
  skippedProblems: number;
  importedDrafts: number;
  skippedDrafts: number;
  importedAnalyses: number;
  skippedAnalyses: number;
  importedJournalDays: number;
  importedJournalEntries: number;
  skippedJournalEntries: number;
}
