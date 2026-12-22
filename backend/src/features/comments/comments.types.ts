/** Where a comment hangs: on the resource itself (null) or on one of its solutions. */
export interface CommentPlace {
  resourceId: string;
  solutionId: string | null;
}
