export type VoteValue = 1 | -1;

export interface VoteResult {
  score: number;
  myVote: VoteValue | null;
}

export interface MyVote {
  solutionId: string;
  value: number;
}
