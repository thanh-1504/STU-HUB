export type VoteValue = 1 | -1;

export interface VoteResult {
  score: number;
  myVote: VoteValue | null;
}

export interface RatingResult {
  ratingAvg: number;
  ratingCount: number;
  myStars: number | null;
}

export interface MyRating {
  stars: number | null;
}

export interface MyVote {
  solutionId: string;
  value: number;
}
