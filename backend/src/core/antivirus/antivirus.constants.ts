/** Bytes sent to clamd per INSTREAM chunk. */
export const CHUNK_BYTES = 64 * 1024;
/** Time to connect to clamd. */
export const CONNECT_TIMEOUT_MS = 5_000;
/**
 * Longest silence on the socket. clamd says nothing until it has scanned the whole
 * stream, and a 50 MB ZIP can take a while.
 */
export const IDLE_TIMEOUT_MS = 120_000;
/** A reply longer than this is not clamd. */
export const MAX_REPLY_BYTES = 4096;
