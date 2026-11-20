import { fromNodeHeaders } from "better-auth/node";
import type { FastifyReply, FastifyRequest } from "fastify";
import { CLIENT_IP_HEADER } from "../auth/auth.ts";

/**
 * Headers to hand to better-auth: the original request headers plus the client IP
 * as resolved by Fastify. Any client-supplied value of the internal header is overwritten.
 */
export function authHeaders(request: FastifyRequest): Headers {
  const headers = fromNodeHeaders(request.headers);
  headers.set(CLIENT_IP_HEADER, request.ip);
  return headers;
}

/** Copies a Fetch API Response (from better-auth) onto a Fastify reply. */
export async function sendFetchResponse(reply: FastifyReply, response: Response) {
  reply.status(response.status);
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "set-cookie") reply.header(key, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) reply.header("set-cookie", cookies);
  const body = response.body ? await response.text() : null;
  return reply.send(body);
}

/** Copies only the Set-Cookie headers from a Fetch API Response. */
export function forwardCookies(reply: FastifyReply, response: Response) {
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) reply.header("set-cookie", cookies);
}
