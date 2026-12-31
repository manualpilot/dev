/** The argument with which the executable takes care of the network of a sandbox, instead of starting the server. */
export const NETWORK_COMMAND = "network-process";

/** The socket that the server listens on, in the directory that both have for a sandbox. */
export const SERVER_SOCKET = "server.sock";

/** The socket that leads to a port of the sandbox. */
export function getForwardSocket(port: number) {
  return `forward-${port}.sock`;
}
