/** Keys per DeleteObjects request, the S3 API's maximum. */
export const DELETE_BATCH = 1000;

/** The SDK waits forever by default. */
export const R2_TIMEOUTS = {
  connectionTimeout: 5_000,
  // Until R2 starts to answer; only logged unless throwOnRequestTimeout is set.
  requestTimeout: 30_000,
  throwOnRequestTimeout: true,
  // Silence on the socket, also in the middle of a download: the body stream then fails.
  socketTimeout: 30_000,
};
