import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TokenProvider } from '../src/auth.js';
import { createASCClient } from '../src/client.js';
import { registerAnalyticsReports } from '../src/domains/analytics-reports.js';
import { registerAssetUpload } from '../src/domains/asset-upload.js';
import { registerSalesReports } from '../src/domains/sales-reports.js';
import {
  assertSegmentUrl,
  assertUploadUrl,
  rememberUploadUrls,
  resolveReportPath,
  writeReport,
} from '../src/safe-io.js';

// Tool arguments are untrusted (an agent can be steered by text it reads).
// These pin that no argument can pick a host outside Apple, and that saveTo
// can't replace a file.

const SEGMENT = 'https://asp-us-west-2.s3.us-west-2.amazonaws.com/reports/x?X-Amz-Signature=y';
type Handler = (args: Record<string, unknown>) => Promise<{
  isError?: boolean;
  content: Array<{ text: string }>;
}>;
const tools = new Map<string, Handler>();
const server = {
  registerTool: (name: string, _config: unknown, handler: Handler) => tools.set(name, handler),
} as never;
const run = (name: string, args: Record<string, unknown>) => (tools.get(name) as Handler)(args);

let dir: string;
const fetchMock = vi.fn();
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'safe-io-'));
  fetchMock.mockReset().mockImplementation(async () => new Response('a,b\n1,2\n'));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(TokenProvider.prototype, 'getToken').mockResolvedValue('FAKE');
  vi.stubEnv('ASC_ALLOWED_STORAGE_HOSTS', '');
  const client = createASCClient({} as never);
  registerAssetUpload(server);
  registerAnalyticsReports(server, client);
  registerSalesReports(server, client);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('storage hosts', () => {
  it("accepts Apple's own hosts", () => {
    expect(() => assertSegmentUrl(SEGMENT)).not.toThrow();
  });

  it.each([
    'https://evil.test/x',
    'http://store-030.blobstore.apple.com/x',
    'https://store.blobstore.apple.com.evil.test/x',
    'https://evilapple.com/x',
    'https://store.apple.com@evil.test/x',
    'https://user:pw@store.apple.com/x',
    'https://store.apple.com:8443/x',
    'https://other-bucket.s3.us-west-2.amazonaws.com/x',
    'http://169.254.169.254/latest/meta-data',
    'http://localhost:3000/',
    'file:///etc/hosts',
  ])('refuses %s', (url) => {
    expect(() => assertSegmentUrl(url)).toThrow(/Refused/);
  });

  it('can be widened by the environment, by exact host only', () => {
    vi.stubEnv('ASC_ALLOWED_STORAGE_HOSTS', 'new.storage.test, other.test');
    expect(() => assertSegmentUrl('https://new.storage.test/x')).not.toThrow();
    expect(() => assertSegmentUrl('https://sub.new.storage.test/x')).toThrow(/Refused/);
  });
});

describe('upload urls', () => {
  const op = (url: string) => ({ attributes: { uploadOperations: [{ url }] } });

  it('accepts only urls Apple returned, in data, a list or included', () => {
    const urls = ['one', 'list', 'inc'].map((n) => `https://s.blobstore.apple.com/${n}?sig=1`);
    const [one, list, inc] = urls as [string, string, string];
    for (const u of urls) expect(() => assertUploadUrl(u)).toThrow(/Refused/);
    rememberUploadUrls({ data: op(one) });
    rememberUploadUrls({ data: [op(list)], included: [op(inc)] });
    for (const u of urls) expect(() => assertUploadUrl(u)).not.toThrow();
    expect(() => assertUploadUrl(`${one}&x=2`)).toThrow(/Refused/);
  });

  it('ignores responses without upload operations', () => {
    for (const r of [null, undefined, {}, { data: null }, { data: { attributes: null } }]) {
      expect(() => rememberUploadUrls(r)).not.toThrow();
    }
  });
});

describe('saveTo', () => {
  it('writes a new report and refuses to overwrite it', () => {
    const path = join(dir, 'r.csv');
    writeReport(resolveReportPath(path), 'one');
    expect(readFileSync(path, 'utf8')).toBe('one');
    expect(() => resolveReportPath(path)).toThrow(/already exists/);
    expect(() => writeReport(path, 'two')).toThrow(/already exists/);
    expect(readFileSync(path, 'utf8')).toBe('one');
  });

  it('does not follow a dangling symlink', () => {
    const link = join(dir, 'link.csv');
    symlinkSync(join(dir, 'target.sh'), link);
    expect(() => writeReport(resolveReportPath(link), 'x')).toThrow(/already exists/);
  });

  it.each([
    '\\\\evil.test\\s\\r.csv',
    '//evil.test/s/r.csv',
    '\\\\?\\UNC\\evil.test\\s\\r.csv',
  ])('refuses the network path %s', (path) => {
    expect(() => resolveReportPath(path)).toThrow(/network or device/);
  });

  it('refuses relative paths and non-report files', () => {
    expect(() => resolveReportPath('r.csv')).toThrow(/absolute/);
    for (const name of ['.zshrc', 'x.plist', 'x.sh', 'report']) {
      expect(() => resolveReportPath(join(dir, name))).toThrow(/\.csv, \.tsv or \.txt/);
    }
  });
});

describe('through the tools', () => {
  it('asc_upload_asset_chunk never sends a local file to another host', async () => {
    const file = join(dir, 'secret.txt');
    writeFileSync(file, 'secret');
    const args = { method: 'PUT', localFilePath: file, offset: 0, length: 6 };
    // The second is Apple's storage, but another account's upload slot.
    const issued = 'https://store-030.blobstore.apple.com/mine';
    for (const url of ['https://evil.test/u', issued]) {
      expect((await run('asc_upload_asset_chunk', { ...args, url })).isError).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    // Reading the asset through the client is what makes its url usable.
    fetchMock.mockImplementationOnce(
      async () =>
        new Response(
          JSON.stringify({ data: { attributes: { uploadOperations: [{ url: issued }] } } }),
        ),
    );
    await createASCClient({} as never).request('/v1/appScreenshots/x');
    const ok = await run('asc_upload_asset_chunk', { ...args, url: issued });
    expect(ok.isError).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('segment download refuses other hosts and existing files before fetching', async () => {
    const taken = join(dir, 'taken.csv');
    writeFileSync(taken, 'ORIGINAL');
    const base = { maxRows: 5, raw: false };
    const tool = 'asc_download_analytics_report_segment';
    expect((await run(tool, { ...base, url: 'https://evil.test/a' })).isError).toBe(true);
    expect((await run(tool, { ...base, url: SEGMENT, saveTo: taken })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readFileSync(taken, 'utf8')).toBe('ORIGINAL');
    const fresh = join(dir, 'fresh.csv');
    expect((await run(tool, { ...base, url: SEGMENT, saveTo: fresh })).isError).toBeUndefined();
    expect(readFileSync(fresh, 'utf8')).toBe('a,b\n1,2\n');
  });

  it('sales and finance reports refuse existing files before fetching', async () => {
    const taken = join(dir, 'taken.tsv');
    writeFileSync(taken, 'ORIGINAL');
    const common = { vendorNumber: '1', maxRows: 5, raw: false, saveTo: taken };
    const sales = { ...common, reportType: 'SALES', reportSubType: 'SUMMARY', frequency: 'DAILY' };
    const finance = {
      ...common,
      regionCode: 'ZZ',
      reportDate: '2026-01',
      reportType: 'FINANCIAL',
    };
    for (const r of [
      await run('asc_get_sales_report', sales),
      await run('asc_get_finance_report', finance),
    ]) {
      expect(r.isError).toBe(true);
      expect(r.content[0]?.text).toContain('already exists');
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readFileSync(taken, 'utf8')).toBe('ORIGINAL');
  });
});

describe('the API client', () => {
  const client = () => createASCClient({} as never);

  it.each([
    'https://evil.test/next',
    '@evil.test/x',
    '.evil.test/x',
    'http://api.appstoreconnect.apple.com/v1/apps',
  ])('never sends the token to %s', async (path) => {
    await expect(client().request(path)).rejects.toThrow(/Refused/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still follows Apple's absolute pagination links", async () => {
    fetchMock.mockImplementation(async () => new Response('{"data":[]}'));
    await client().request('https://api.appstoreconnect.apple.com/v1/apps?cursor=x');
    await client().request('/v1/apps');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
