import { createHash, timingSafeEqual } from "node:crypto";

const INTERNAL_TOKEN_HEADER = "x-internal-token";
const UNAUTHORIZED_BODY = "unauthorized";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Every route under `/internal/` sits behind one shared-secret guard. */
export function isInternalPath(pathname: string): boolean {
  return pathname === "/internal" || pathname.startsWith("/internal/");
}

/**
 * Check the shared secret on a request under `/internal/`.
 *
 * Both values are hashed to SHA-256 before `timingSafeEqual`, so a missing,
 * empty, wrong, or wrong-length header takes the same path and never throws.
 * An unset or empty configured token rejects every request.
 */
export function internalRequestAuthorized(
  req: Request,
  token: string | undefined,
): boolean {
  const secret = token ?? "";
  const expected = digest(secret);
  const presented = digest(req.headers.get(INTERNAL_TOKEN_HEADER) ?? "");
  const matches = timingSafeEqual(expected, presented);
  return secret.length > 0 && matches;
}

export function unauthorizedInternal(): Response {
  return new Response(UNAUTHORIZED_BODY, { status: 401 });
}
