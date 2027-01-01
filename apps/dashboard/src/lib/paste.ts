import { isRecord } from "./json";
import { MAX_NAME_LENGTH } from "./projects";

/** A project someone pasted in: the workspace to read and the token to read it with. */
export type Paste = { readonly name: string; readonly host: string; readonly token: string };

const TINYBIRD_API = /^api(?:\.[a-z0-9-]+)*\.tinybird\.co$/;
const LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1"];
const TOKEN = /^[\x21-\x7e]{1,1000}$/;

const typed = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const isTinybird = ({ protocol, hostname, port }: URL): boolean => protocol === "https:" && port === "" && TINYBIRD_API.test(hostname);

const isLocal = ({ protocol, hostname }: URL): boolean => protocol === "http:" && LOCAL_HOSTS.includes(hostname);

/** The server sends the token to this address, so only Tinybird's own are taken. */
const tinybirdOrigin = (raw: string, allowLocal: boolean): string | undefined => {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  const known = isTinybird(url) || (allowLocal && isLocal(url));
  return known && url.href === `${url.origin}/` ? url.origin : undefined;
};

export const readPaste = (body: unknown, { allowLocal }: { readonly allowLocal: boolean }): Paste | { readonly error: string } => {
  const fields = isRecord(body) ? body : {};
  const name = typed(fields.name);
  if (name === "" || name.length > MAX_NAME_LENGTH) return { error: `Give the project a name of 1 to ${MAX_NAME_LENGTH} characters` };
  const host = tinybirdOrigin(typed(fields.host), allowLocal);
  if (host === undefined) return { error: "Give the workspace’s API address, such as https://api.us-east.aws.tinybird.co" };
  const token = typed(fields.token);
  if (token === "") return { error: "Paste the workspace’s read token" };
  return TOKEN.test(token) ? { name, host, token } : { error: "That is not a Tinybird token" };
};
