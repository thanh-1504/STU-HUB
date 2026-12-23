/** Next to the API, so one proxy rule covers both. */
export const SOCKET_PATH = '/api/v1/socket.io';
/** A client that opened a connection must have signed in by then. */
export const SOCKET_CONNECT_TIMEOUT_MS = 10_000;
/** Clients only send their token, so anything larger is refused. */
export const SOCKET_MAX_MESSAGE_BYTES = 10_000;
