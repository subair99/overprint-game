/** Request and response shapes shared by the client and the server. */
import type { Action, Hint, Ink, Placement, ProofGrade, Puzzle, Solution } from './press';

export type ErrorResponse = {
  type: 'error';
  message: string;
};

/** This player's state for a day. */
export interface PlayState {
  finished: boolean;
  /** Every press made in the scored attempt, undone ones included. */
  presses: number;
  hintsUsed: number;
  grade: ProofGrade | null;
  /** Position in the day's edition, e.g. 37 for "37/212". */
  edition: number | null;
}

/** Where the subreddit was fooled: the block most players pressed first. */
export interface GhostInk {
  blockId: string;
  /** How many players pressed it first. */
  count: number;
  /** How many players have finished. */
  total: number;
  /** Where that block really goes in the press order, 1-based. */
  truePosition: number;
  /** Where most of those players put it, for the wash on the proof. */
  placement: Placement | null;
}

export interface TodayResponse {
  type: 'today';
  day: string;
  dayName: string;
  /** Print number, counting from launch day. */
  number: number;
  /** True when viewing an older day from the Archive: nothing is scored. */
  practice: boolean;
  puzzle: Puzzle;
  play: PlayState;
  /** Prints pulled so far today. */
  editions: number;
  streak: number;
  username: string | null;
  /** Only sent once the player has finished (or in practice after solving). */
  solution: Solution | null;
  ghost: GhostInk | null;
  /** This player has already pinned today's card to the post. */
  pinned: boolean;
  /** Set when this post is a Sunday Broadside rather than a daily print. */
  broadside: Broadside | null;
}

export interface SubmitRequest {
  day: string;
  actions: Action[];
}

export interface SubmitResponse {
  type: 'submit';
  practice: boolean;
  grade: ProofGrade;
  presses: number;
  hintsUsed: number;
  par: number;
  edition: number | null;
  editions: number;
  streak: number;
  solution: Solution;
  ghost: GhostInk | null;
  /** The block this player pressed first. */
  firstBlock: string | null;
}

export interface HintRequest {
  day: string;
  level: 1 | 2 | 3;
}

export interface HintResponse {
  type: 'hint';
  hint: Hint;
  hintsUsed: number;
}

// ---- Step 7: Title Council and Pin to wall ----

export interface TitleEntry {
  id: string;
  text: string;
  by: string;
  votes: number;
  /** Proposed by this player. */
  mine: boolean;
}

export interface TitlesResponse {
  type: 'titles';
  day: string;
  /** False once the day's job has settled the winner. */
  open: boolean;
  /** Only players who have pulled the print can propose and vote. */
  canTake: boolean;
  canModerate: boolean;
  titles: TitleEntry[];
  total: number;
  myTitle: string | null;
  myVote: string | null;
  winner: { text: string; by: string; votes: number } | null;
}

export interface ProposeTitleRequest {
  day: string;
  text: string;
}

export interface TitleIdRequest {
  day: string;
  id: string;
}

export interface PinRequest {
  day: string;
}

export interface PinResponse {
  type: 'pin';
  /** Posted as the player; false means the app posted it on their behalf. */
  asUser: boolean;
}

// ---- Step 8b: the Archive ----

export interface ArchivePrint {
  day: string;
  number: number;
  dayName: string;
  w: number;
  h: number;
  target: Ink[];
  /** This player's scored grade on that day's own post, if they played it. */
  grade: ProofGrade | null;
  /** The Title Council's winner, once settled. */
  title: string | null;
}

export interface ArchiveResponse {
  type: 'archive';
  /** The post's own day; the Archive lists the days before it. */
  today: string;
  prints: ArchivePrint[];
}

// ---- Step 9: the Sunday Broadside ----

export interface BroadsideDay {
  day: string;
  number: number;
  dayName: string;
  w: number;
  h: number;
  target: Ink[];
  title: string | null;
  editions: number;
  /** Share of prints that were Clean Proofs, 0–100; null if nobody printed. */
  cleanPct: number | null;
}

export interface Broadside {
  /** First and last day covered. */
  from: string;
  to: string;
  days: BroadsideDay[];
  prints: number;
  /** Print number of the busiest day and of the hardest (lowest clean share). */
  busiest: number | null;
  hardest: number | null;
}
