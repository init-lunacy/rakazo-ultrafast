import { redactSecrets, redactShownSecrets } from "@rakazo/core";

export function combineSignals(...signals: Array<AbortSignal | undefined>): AbortSignal {
  return AbortSignal.any(signals.filter((signal): signal is AbortSignal => Boolean(signal)));
}

/** The error's message, or for one without (e.g. a happy-eyeballs AggregateError) what its
 * inner errors, cause, name or code say, so a failure never reads as an empty string. */
function errorMessage(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) return String(error) || "unknown error";
  if (error.message) return error.message;
  if (depth < 3) {
    const inner = error instanceof AggregateError ? error.errors[0] : error.cause;
    if (inner !== undefined) return errorMessage(inner, depth + 1);
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" || typeof code === "number"
    ? `${error.name} ${code}`
    : `${error.name} without a message`;
}

export function sanitizeConnectorError(error: unknown, secrets: string[] = []): string {
  const message = errorMessage(error);
  return redactSecrets(
    message
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
      .replace(/trg_(?:live|test)_[A-Za-z0-9_-]+/g, "[redacted]"),
    secrets,
  ).slice(0, 2_000);
}

export function redactConnectorPayload(value: unknown, secrets: string[]): unknown {
  if (secrets.length === 0) return value;
  try {
    return redactPayloadValue(JSON.parse(JSON.stringify(value)), secrets);
  } catch {
    return { ok: true };
  }
}

/**
 * Page tool results with the run's secrets taken out. A snapshot writes control names and values as
 * quoted strings, so a secret with a quote, a backslash or a line break reads differently there:
 * hide it in that form too. Where the computer's page browser cut page text, it sends the text the
 * cut left out beside it, set apart: a secret the cut split is found there, and that text is dropped.
 */
export function redactBrowserResult<T>(result: T, secrets: string[]): unknown {
  const forms = secrets.flatMap((secret) => {
    const quoted = JSON.stringify(secret).slice(1, -1);
    return quoted === secret ? [secret] : [secret, quoted];
  });
  try {
    return redactPayloadValue(JSON.parse(JSON.stringify(result)), forms, shownPageText);
  } catch {
    return { ok: true };
  }
}

/** Text the page browser left out at a cut, set apart; one never closed runs to the end. */
const LEFT_OUT = /\uE000([^\uE001]*)(?:\uE001|$)/g;

function shownPageText(text: string, secrets: string[]): string {
  if (!text.includes("\uE000")) return redactSecrets(text, secrets);
  const parts: Array<[string, boolean]> = [];
  let at = 0;
  for (const match of text.matchAll(LEFT_OUT)) {
    parts.push([text.slice(at, match.index), true], [match[1] ?? "", false]);
    at = match.index + match[0].length;
  }
  parts.push([text.slice(at), true]);
  return redactShownSecrets(parts, secrets);
}

function redactPayloadValue(
  value: unknown,
  secrets: string[],
  redact: (text: string, secrets: string[]) => string = redactSecrets,
): unknown {
  if (typeof value === "string") return redact(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactPayloadValue(item, secrets, redact));
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    const serialized = String(value);
    return redactSecrets(serialized, secrets) === serialized ? value : "[redacted]";
  }
  if (typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      redactSecrets(key, secrets),
      redactPayloadValue(item, secrets, redact),
    ]),
  );
}

/** A URL without credentials, query or fragment, which can carry tokens or login codes. */
export function redactUrlSecrets(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return raw;
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    // Never echo unparsed input — it may still contain userinfo/secrets.
    return "[invalid URL]";
  }
}
