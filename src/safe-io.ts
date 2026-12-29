import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, isAbsolute } from 'node:path';

// Guards for the few tools whose arguments name a URL or a local file.
//
// The caller is an LLM agent, and an agent can be steered by text it reads
// (a customer review, a web page). So a URL or path argument is treated as
// untrusted even though the server runs locally: without these checks one tool
// call could send any local file to any host, or replace any local file with
// downloaded bytes. The allow-list can only be widened by the person running
// the server (ASC_ALLOWED_STORAGE_HOSTS), never by a tool argument.

// Analytics segments are pre-signed S3 URLs. The bucket host is pinned whole:
// anyone can create an amazonaws.com bucket. Seen on every live segment
// (2026-12-29).
const SEGMENT_HOSTS = ['asp-us-west-2.s3.us-west-2.amazonaws.com'];

function extraHosts(): string[] {
  return (process.env.ASC_ALLOWED_STORAGE_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
}

function assertStorageUrl(raw: string, allowed: (host: string) => boolean, what: string): void {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  const standard = url.protocol === 'https:' && url.port === '' && !url.username && !url.password;
  if (standard && (allowed(host) || extraHosts().includes(host))) return;
  throw new Error(
    `Refused: ${what} must be an https URL on Apple's storage, got ${url.protocol}//${url.host}. Nothing was sent. If Apple really returned this host, the person running this server can add it to the ASC_ALLOWED_STORAGE_HOSTS environment variable (exact hostnames, comma-separated).`,
  );
}

const isAppleHost = (host: string): boolean => host.endsWith('.apple.com');

// Upload URLs are checked by origin, not by host: Apple's storage is shared, so
// any developer account can get a pre-signed URL on the same hosts. Only URLs
// Apple returned to THIS server, on a call made with its own token, are usable.
const issuedUploadUrls = new Set<string>();

interface MaybeAsset {
  attributes?: { uploadOperations?: Array<{ url?: unknown }> | null } | null;
}

/** Remember the uploadOperations urls in an App Store Connect response. Called by the client. */
export function rememberUploadUrls(response: unknown): void {
  const doc = response as { data?: MaybeAsset | MaybeAsset[]; included?: MaybeAsset[] } | null;
  for (const resource of [doc?.data ?? [], doc?.included ?? []].flat()) {
    const operations = resource?.attributes?.uploadOperations;
    if (!Array.isArray(operations)) continue;
    for (const op of operations) if (typeof op?.url === 'string') issuedUploadUrls.add(op.url);
  }
}

/** Refuse any upload url that Apple did not issue to this server process. */
export function assertUploadUrl(raw: string): void {
  if (raw.startsWith('https://') && issuedUploadUrls.has(raw)) return;
  throw new Error(
    'Refused: this url was not returned by App Store Connect to this server. Nothing was sent. Pass an uploadOperations[] url verbatim from the reserve response. If the server restarted since, fetch the asset again with its asc_get_* tool first, or use the matching composite asc_upload_* tool.',
  );
}

/** Where analytics report segments are downloaded from. */
export function assertSegmentUrl(raw: string): void {
  assertStorageUrl(raw, (h) => isAppleHost(h) || SEGMENT_HOSTS.includes(h), 'the segment url');
}

const REPORT_EXTENSIONS = new Set(['.csv', '.tsv', '.txt']);

/** Validate a saveTo argument and return the resolved path. Throws before anything is fetched. */
export function resolveReportPath(saveTo: string): string {
  const path = saveTo.startsWith('~/') ? saveTo.replace('~', homedir()) : saveTo;
  // Windows network and device paths (\\host\share, //host/share, \\?\…): even an
  // existence check would contact the host. Must run before any fs call.
  if (/^[\\/]{2}/.test(path)) {
    throw new Error('Refused: saveTo must be a local path, not a network or device path.');
  }
  if (!isAbsolute(path)) {
    throw new Error(`Refused: saveTo must be an absolute path (or start with ~/), got ${saveTo}.`);
  }
  if (!REPORT_EXTENSIONS.has(extname(path).toLowerCase())) {
    throw new Error(`Refused: saveTo must end in .csv, .tsv or .txt, got ${saveTo}.`);
  }
  if (existsSync(path)) throw alreadyExists(path);
  return path;
}

function alreadyExists(path: string): Error {
  return new Error(
    `Refused: ${path} already exists, and saveTo never overwrites. Pick a new file name.`,
  );
}

/** Write a report to a path from resolveReportPath. `wx` also refuses symlinks and races. */
export function writeReport(path: string, text: string): void {
  try {
    writeFileSync(path, text, { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw alreadyExists(path);
    throw err;
  }
}
