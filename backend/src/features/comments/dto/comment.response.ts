interface Author {
  /** Lets the UI offer "Xóa" on the reader's own comments. */
  id: string;
  displayName: string;
}

export interface ReplyResponse {
  id: string;
  /** The UI then shows "Bình luận đã bị xóa"; `body` and `author` are null. */
  isDeleted: boolean;
  body: string | null;
  /** Null for a deleted comment, or when the author's account no longer exists. */
  author: Author | null;
  createdAt: string;
}

export interface CommentResponse extends ReplyResponse {
  solutionId: string | null;
  replies: ReplyResponse[];
}

interface ReplyRow {
  id: string;
  body: string;
  deletedAt: Date | null;
  createdAt: Date;
  author: Author | null;
}

interface CommentRow extends ReplyRow {
  solutionId: string | null;
  replies: ReplyRow[];
}

/** The only way out for a comment: a deleted body never leaves the server. */
function toReplyResponse(row: ReplyRow): ReplyResponse {
  const isDeleted = row.deletedAt !== null;
  return {
    id: row.id,
    isDeleted,
    body: isDeleted ? null : row.body,
    author:
      isDeleted || !row.author
        ? null
        : { id: row.author.id, displayName: row.author.displayName },
    createdAt: row.createdAt.toISOString(),
  };
}

export function toCommentResponse(row: CommentRow): CommentResponse {
  return {
    ...toReplyResponse(row),
    solutionId: row.solutionId,
    replies: row.replies.map(toReplyResponse),
  };
}
