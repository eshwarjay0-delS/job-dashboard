import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = resolve(process.cwd())
function loadTS(file, mocks, sandbox = {}) {
  const source = readFileSync(resolve(root, file), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, {
    module, exports: module.exports, require: id => id in mocks ? mocks[id] : require(id),
    AbortController, AbortSignal, setTimeout, clearTimeout, Date, URL, ...sandbox,
  }, { filename: file })
  return module.exports
}

test('runner forwards the portal signal to fetch and lease-fenced write RPCs', async () => {
  const fetchSignals = [], upsertSignals = [], retireSignals = []
  const rpcCalls = []
  const outcomes = {
    acquire_mfit_crawl_run_lease: { data: true, error: null },
    upsert_mfit_crawl_jobs_with_lease: { data: 1, error: null },
    retire_mfit_crawl_jobs_with_lease: { data: 0, error: null },
    release_mfit_crawl_run_lease: { data: true, error: null },
  }
  const service = {
    rpc(name, args) {
      rpcCalls.push({ name, args })
      const builder = {
        abortSignal(signal) {
          if (name === 'upsert_mfit_crawl_jobs_with_lease') upsertSignals.push(signal)
          if (name === 'retire_mfit_crawl_jobs_with_lease') retireSignals.push(signal)
          return this
        },
        then(resolve, reject) {
          return Promise.resolve(outcomes[name] || { data: null, error: { message: 'unexpected RPC' } }).then(resolve, reject)
        },
      }
      return builder
    },
    from(table) {
      assert.equal(table, 'mfit_crawl_runs', 'job writes must use the fenced RPC, not table mutations')
      return {
        insert() { return { select() { return { single: async () => ({ data: { id: 'run-1' }, error: null }) } } } },
        update() { return { eq() { return this }, then(resolve, reject) { return Promise.resolve({ error: null }).then(resolve, reject) } } },
      }
    },
  }
  const fakeFetch = async (_url, init) => {
    fetchSignals.push(init.signal)
    return { ok: true, text: async () => 'synthetic listing' }
  }
  const collect = loadTS('src/lib/crawl/collect.ts', {}, { fetch: fakeFetch })
  const adapter = {
    portal: 'synthetic-run37', firm: 'Synthetic',
    listUrls: ['https://jobs.example.test/list'],
    parseList: () => [{
      title: 'Contract Security Analyst',
      url: 'https://jobs.example.test/role/1',
      location: 'Remote',
      engagement: 'Contract',
      payRange: '$70-$85/hr',
      postedAt: '2026-11-28',
      description: 'Synthetic listing',
    }],
  }
  const { runCrawl } = loadTS('src/lib/crawl/runner.ts', {
    '@/lib/supabase/service': { createServiceClient: () => service },
    './adapters': { ADAPTERS: [adapter] },
    './classify': { classifyWorkType: () => 'contract', normalizeDate: () => null },
    './collect': collect,
    './text': { scrubContacts: text => text },
  }, { fetch: fakeFetch })
  const results = await runCrawl()
  assert.equal(results.length, 1)
  assert.equal(results[0].portal, 'synthetic-run37')
  assert.equal(results[0].firm, 'Synthetic')
  assert.equal(results[0].found, 1)
  assert.equal(results[0].upserted, 1)
  assert.equal(fetchSignals.length, 1)
  assert.equal(upsertSignals.length, 1)
  assert.equal(retireSignals.length, 1)
  assert.equal(upsertSignals[0], retireSignals[0], 'both write RPCs receive the portal signal')
  assert.ok(fetchSignals[0] instanceof AbortSignal, 'fetch receives a request-level signal')
  assert.ok(upsertSignals[0] instanceof AbortSignal, 'upsert RPC receives a signal')
  assert.notEqual(fetchSignals[0], upsertSignals[0], 'fetch wraps the portal signal so its own request timeout remains available')
  assert.deepEqual(rpcCalls.map(call => call.name), [
    'acquire_mfit_crawl_run_lease',
    'upsert_mfit_crawl_jobs_with_lease',
    'retire_mfit_crawl_jobs_with_lease',
    'release_mfit_crawl_run_lease',
  ])
  const token = rpcCalls[0].args.p_lease_token
  assert.equal(rpcCalls[1].args.p_lease_token, token, 'job upsert must use the acquiring lease token')
  assert.equal(rpcCalls[2].args.p_lease_token, token, 'retirement must use the acquiring lease token')
  assert.equal(rpcCalls[3].args.p_lease_token, token, 'only the acquiring invocation can release the lease')
  assert.equal(rpcCalls[1].args.p_rows.length, 1)
  assert.equal(rpcCalls[1].args.p_rows[0].portal, 'synthetic-run37')
  assert.equal(rpcCalls[1].args.p_rows[0].url, 'https://jobs.example.test/role/1')
  assert.equal(rpcCalls[2].args.p_portal, 'synthetic-run37')
  const runnerSource = readFileSync(resolve(root, 'src/lib/crawl/runner.ts'), 'utf8')
  assert.match(runnerSource, /politeFetcher\(adapter\.gapMs \?\? 600,\s*25_000,\s*signal\)/, 'runner forwards the portal signal into the fetcher')
  assert.doesNotMatch(runnerSource, /\.from\(["']mfit_crawl_jobs["']\)\.(?:upsert|update)/, 'job writes must not fall back to direct table mutations')
})

function leaseRunner({ acquired = true, acquireError = null, quarantined = false, runInsertError = null, missingRunId = false, finishError = null } = {}) {
  const calls = []
  let fromCalls = 0
  let crawlCalls = 0
  const adapter = { portal: 'synthetic-lease', firm: 'Synthetic' }
  const service = {
    async rpc(name, args) {
      calls.push({ name, args })
      if (name === 'acquire_mfit_crawl_run_lease') return { data: acquired, error: acquireError }
      if (name === 'release_mfit_crawl_run_lease') return { data: true, error: null }
      throw new Error('unexpected RPC')
    },
    from(table) {
      fromCalls++
      assert.equal(table, 'mfit_crawl_runs')
      return {
        insert() { return { select() { return { single: async () => ({ data: missingRunId ? null : { id: 'lease-run' }, error: runInsertError }) } } } },
        update() {
          return {
            eq(column, value) {
              assert.equal(column, 'id')
              assert.equal(value, 'lease-run')
              return {
                then(resolve, reject) {
                  return Promise.resolve({ error: finishError }).then(resolve, reject)
                },
              }
            },
          }
        },
      }
    },
  }
  const collect = {
    collectJobs: async () => [],
    politeFetcher: () => async () => '',
    async crawlEach(adapters) {
      crawlCalls++
      return adapters.map(item => quarantined
        ? { adapter: item, error: 'timed out', quarantined: true }
        : { adapter: item, value: { portal: item.portal, firm: item.firm, found: 0, upserted: 0 } })
    },
  }
  const mod = loadTS('src/lib/crawl/runner.ts', {
    '@/lib/supabase/service': { createServiceClient: () => service },
    './adapters': { ADAPTERS: [adapter] },
    './classify': { classifyWorkType: () => 'contract', normalizeDate: () => null },
    './collect': collect,
    './text': { scrubContacts: value => value },
  })
  return { ...mod, calls, get fromCalls() { return fromCalls }, get crawlCalls() { return crawlCalls } }
}

test('a second serverless invocation fails closed while the global crawler lease is held', async () => {
  const runner = leaseRunner({ acquired: false })
  await assert.rejects(runner.runCrawl(), error => error?.name === 'CrawlAlreadyRunningError')
  assert.equal(runner.fromCalls, 0, 'a rejected lease must not create a run row')
  assert.equal(runner.crawlCalls, 0, 'a rejected lease must not start any portal')
  assert.deepEqual(runner.calls.map(call => call.name), ['acquire_mfit_crawl_run_lease'])
})

test('a quarantined non-cooperative portal keeps the cross-instance lease until expiry', async () => {
  const runner = leaseRunner({ quarantined: true })
  const results = await runner.runCrawl()
  assert.match(results[0].error, /timed out/)
  assert.deepEqual(runner.calls.map(call => call.name), ['acquire_mfit_crawl_run_lease'])
  assert.equal(runner.fromCalls, 2, 'the run is recorded but its lease is intentionally retained')
})

test('a lease RPC failure prevents the crawler from starting', async () => {
  const runner = leaseRunner({ acquireError: { message: 'RPC unavailable' } })
  await assert.rejects(runner.runCrawl(), /Unable to acquire the contract crawler lease/)
  assert.equal(runner.fromCalls, 0)
  assert.equal(runner.crawlCalls, 0)
})

test('the cross-instance lease migration is service-only and outlives the maximum route duration', () => {
  const migration = readFileSync(resolve(root, 'supabase/migrations/20261128194000_mfit_crawl_run_lease.sql'), 'utf8')
  assert.match(migration, /enable row level security/i)
  assert.match(migration, /revoke all on public\.mfit_crawl_run_leases from public, anon, authenticated, service_role/i)
  assert.match(migration, /interval '15 minutes'/i)
  assert.match(migration, /grant execute on function public\.acquire_mfit_crawl_run_lease\(uuid\) to service_role/i)
  assert.match(migration, /grant execute on function public\.release_mfit_crawl_run_lease\(uuid\) to service_role/i)
  const runRoute = readFileSync(resolve(root, 'src/app/api/crawl/run/route.ts'), 'utf8')
  assert.match(runRoute, /export const maxDuration = 300/)
  const jobsRoute = readFileSync(resolve(root, 'src/app/api/crawl/jobs/route.ts'), 'utf8')
  assert.match(jobsRoute, /export const maxDuration = 300/, 'the admin POST route must cover the runner budget')
  assert.match(jobsRoute, /status: 409/)
})


test('a failed crawler run-row insert fails closed before portal work and releases its lease', async () => {
  const runner = leaseRunner({ runInsertError: { message: 'audit insert denied' } })
  await assert.rejects(runner.runCrawl(), /Unable to create crawler audit run: audit insert denied/)
  assert.equal(runner.crawlCalls, 0, 'no portal work starts without a persisted run row')
  assert.equal(runner.fromCalls, 1, 'the failed run-row insert is the only database table operation')
  assert.deepEqual(runner.calls.map(call => call.name), ['acquire_mfit_crawl_run_lease', 'release_mfit_crawl_run_lease'])
})

test('a missing crawler run id fails closed before portal work and releases its lease', async () => {
  const runner = leaseRunner({ missingRunId: true })
  await assert.rejects(runner.runCrawl(), /Unable to create crawler audit run: missing run id/)
  assert.equal(runner.crawlCalls, 0)
  assert.equal(runner.fromCalls, 1)
  assert.deepEqual(runner.calls.map(call => call.name), ['acquire_mfit_crawl_run_lease', 'release_mfit_crawl_run_lease'])
})

test('a completion-write error is surfaced after drained work and releases the lease', async () => {
  const runner = leaseRunner({ finishError: { message: 'finalization denied' } })
  await assert.rejects(runner.runCrawl(), /Unable to finalize crawler audit run lease-run: finalization denied/)
  assert.equal(runner.crawlCalls, 1)
  assert.equal(runner.fromCalls, 2)
  assert.deepEqual(runner.calls.map(call => call.name), ['acquire_mfit_crawl_run_lease', 'release_mfit_crawl_run_lease'])
})


test('server-side write RPCs lock and validate the current lease token and expiry before job mutations (static contract)', () => {
  const migration = readFileSync(resolve(root, 'supabase/migrations/20261128194000_mfit_crawl_run_lease.sql'), 'utf8')
  const upsertStart = migration.indexOf('create or replace function public.upsert_mfit_crawl_jobs_with_lease')
  const retireStart = migration.indexOf('create or replace function public.retire_mfit_crawl_jobs_with_lease')
  assert.ok(upsertStart >= 0 && retireStart > upsertStart, 'both fenced functions must exist')
  const upsert = migration.slice(upsertStart, retireStart)
  const retire = migration.slice(retireStart)
  for (const sql of [upsert, retire]) {
    assert.match(sql, /from public\.mfit_crawl_run_leases[\s\S]*for update/i, 'write transaction must lock the shared lease row')
    assert.match(sql, /v_lease_token is distinct from p_lease_token/i, 'replaced lease tokens must be rejected')
    assert.match(sql, /v_expires_at <= pg_catalog\.clock_timestamp\(\)/i, 'expired leases must be rejected')
    assert.match(sql, /raise exception 'Crawler lease invalid, expired, or replaced'/i)
  }
  assert.match(upsert, /insert into public\.mfit_crawl_jobs/i)
  assert.match(retire, /update public\.mfit_crawl_jobs/i)
  assert.match(migration, /revoke all on function public\.upsert_mfit_crawl_jobs_with_lease\(uuid, jsonb\) from public, anon, authenticated/i)
  assert.match(migration, /grant execute on function public\.upsert_mfit_crawl_jobs_with_lease\(uuid, jsonb\) to service_role/i)
  assert.match(migration, /revoke all on function public\.retire_mfit_crawl_jobs_with_lease\(uuid, text, timestamptz\) from public, anon, authenticated/i)
  assert.match(migration, /grant execute on function public\.retire_mfit_crawl_jobs_with_lease\(uuid, text, timestamptz\) to service_role/i)
})

test('a lease-fenced upsert rejection is reported and never falls back to direct job-table writes', async () => {
  const rpcCalls = []
  const responseByName = {
    acquire_mfit_crawl_run_lease: { data: true, error: null },
    upsert_mfit_crawl_jobs_with_lease: { data: null, error: { message: 'Crawler lease invalid, expired, or replaced' } },
    release_mfit_crawl_run_lease: { data: true, error: null },
  }
  const service = {
    rpc(name, args) {
      rpcCalls.push({ name, args })
      const response = responseByName[name]
      return {
        abortSignal() { return this },
        then(resolve, reject) { return Promise.resolve(response).then(resolve, reject) },
      }
    },
    from(table) {
      assert.equal(table, 'mfit_crawl_runs')
      return {
        insert() { return { select() { return { single: async () => ({ data: { id: 'run-fence' }, error: null }) } } } },
        update() { return { eq() { return this }, then(resolve, reject) { return Promise.resolve({ error: null }).then(resolve, reject) } } },
      }
    },
  }
  const fakeFetch = async () => ({ ok: true, text: async () => 'synthetic listing' })
  const collect = loadTS('src/lib/crawl/collect.ts', {}, { fetch: fakeFetch })
  const adapter = {
    portal: 'synthetic-stale-fence', firm: 'Synthetic',
    listUrls: ['https://jobs.example.test/list'],
    parseList: () => [{ title: 'Contract Security Analyst', url: 'https://jobs.example.test/role/1' }],
  }
  const { runCrawl } = loadTS('src/lib/crawl/runner.ts', {
    '@/lib/supabase/service': { createServiceClient: () => service },
    './adapters': { ADAPTERS: [adapter] },
    './classify': { classifyWorkType: () => 'contract', normalizeDate: () => null },
    './collect': collect,
    './text': { scrubContacts: text => text },
  }, { fetch: fakeFetch })
  const results = await runCrawl()
  assert.match(results[0].error, /upsert: Crawler lease invalid, expired, or replaced/)
  assert.deepEqual(rpcCalls.map(call => call.name), [
    'acquire_mfit_crawl_run_lease',
    'upsert_mfit_crawl_jobs_with_lease',
    'release_mfit_crawl_run_lease',
  ])
  assert.equal(rpcCalls[1].args.p_lease_token, rpcCalls[0].args.p_lease_token)
  const runnerSource = readFileSync(resolve(root, 'src/lib/crawl/runner.ts'), 'utf8')
  assert.doesNotMatch(runnerSource, /\.from\(["']mfit_crawl_jobs["']\)\.(?:upsert|update)/)
})
