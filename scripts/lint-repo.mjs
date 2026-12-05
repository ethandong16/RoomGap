import {execFileSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const DEFAULT_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const ALLOWED_STORAGE_KEYS = new Set(['roomgap-theme', 'roomgap-session', 'roomgap-campus']);
const FORBIDDEN_TERM_KEYS = ['bellSchedule', 'blocks', 'startTime', 'endTime'];
const FORBIDDEN_TRACKED_PATTERNS = [
  /^dist\//,
  /^artifacts\//,
  /^node_modules\//,
  /^\.roomgap-auth\.json$/,
  /^\.roomgap-browser\//,
  /^\.roomgap-login-browser\//,
  /^\.roomgap-.*\.lock$/,
  /(^|\/)roomgap\.env$/,
  /(^|\/)\.env(?:\.(?!example$).+)?$/,
  /\.(?:pem|key|p12|pfx)$/,
  /cookies.*\.json$/i,
  /storage-?state\.json$/i,
];
const TEXT_EXTENSIONS = new Set([
  '.mjs', '.js', '.sh', '.md', '.yml', '.yaml', '.sql', '.css', '.html',
  '.example', '.conf', '.service', '.svg',
]);
const TRAILING_WS_EXEMPT = new Set(['site/fonts/OFL.txt']);
const SHARED_MODEL_SYMBOLS = ['roomDay', 'freeIntervals', 'intervalMask', 'FULL_DAY_MASK'];
const RUNNER_ENTRYPOINTS = [
  'collect-api.mjs',
  'build-dataset.mjs',
  'verify-dataset.mjs',
  'scripts/check-space.mjs',
];

function gitFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'utf8'});
  return out ? out.split('\0').filter(Boolean) : [];
}

function walkFiles(root, dir, predicate, result = []) {
  const full = path.join(root, dir);
  if (!existsSync(full)) return result;
  for (const entry of readdirSync(full, {withFileTypes: true})) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walkFiles(root, rel, predicate, result);
    else if (entry.isFile() && predicate(rel)) result.push(rel);
  }
  return result;
}

function listRuntimeModules(root) {
  const top = readdirSync(root, {withFileTypes: true})
    .filter(e => e.isFile() && e.name.endsWith('.mjs'))
    .map(e => e.name);
  return [
    ...top,
    ...walkFiles(root, 'scripts', f => f.endsWith('.mjs')),
    ...walkFiles(root, 'site', f => f.endsWith('.mjs')),
    ...walkFiles(root, 'functions', f => f.endsWith('.js') || f.endsWith('.mjs')),
  ].sort();
}

function collectLocalImports(root, entrypoints) {
  const visited = new Set();
  const queue = [...entrypoints];
  const importPattern = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]|import\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g;
  while (queue.length) {
    const rel = queue.shift();
    if (visited.has(rel)) continue;
    visited.add(rel);
    const full = path.join(root, rel);
    if (!existsSync(full)) continue;
    const source = readFileSync(full, 'utf8');
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1] || match[2];
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), specifier));
      if (resolved.endsWith('.mjs') && !visited.has(resolved)) queue.push(resolved);
    }
  }
  return [...visited].sort();
}

function githubSlug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .replace(/ /g, '-');
}

function collectHeadings(markdown) {
  const counts = new Map();
  const slugs = new Set();
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^```/.test(line.trim())) { inFence = !inFence; continue; }
    if (inFence) continue;
    const match = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (!match) continue;
    const base = githubSlug(match[1]);
    const seen = counts.get(base) || 0;
    counts.set(base, seen + 1);
    slugs.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return slugs;
}

export function checkCodeInvariants(root = DEFAULT_ROOT) {
  const errors = [];
  const fail = (rule, detail) => errors.push(`[${rule}] ${detail}`);
  const read = rel => readFileSync(path.join(root, rel), 'utf8');

  // 1. Shared semester model single source of truth.
  const bridge = read('site/semester-model.mjs')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('//'));
  if (bridge.length !== 1 || !/^export\s+\*\s+from\s+['"]\.\.\/semester-model\.mjs['"];?$/.test(bridge[0])) {
    fail('shared-model', 'site/semester-model.mjs must be a pure re-export bridge to ../semester-model.mjs');
  }
  for (const rel of walkFiles(root, 'site', f => /\.(?:m?js)$/.test(f) && f !== 'site/semester-model.mjs')) {
    const src = read(rel);
    for (const sym of SHARED_MODEL_SYMBOLS) {
      if (new RegExp(`\\b(?:export\\s+)?(?:function|const|let|var)\\s+${sym}\\b`).test(src)) {
        fail('shared-model', `${rel} redeclares ${sym}; import it from ./semester-model.mjs instead`);
      }
    }
  }
  const distModel = path.join(root, 'dist', 'semester-model.mjs');
  if (existsSync(distModel) && !readFileSync(distModel).equals(readFileSync(path.join(root, 'semester-model.mjs')))) {
    fail('shared-model', 'dist/semester-model.mjs differs from root semester-model.mjs; rebuild with npm run build:web');
  }

  // 2. Collector blank-filter queries must only build the catalog, never occupancy.
  const collectSrc = read('collect-api.mjs');
  const blankMatch = collectSrc.match(/const\s+(\w+)\s*=\s*await\s+request\(\{[^}]*xqh\s*:\s*''[^}]*jxlh\s*:\s*''[^}]*\}\)/);
  if (!blankMatch) {
    fail('blank-filter', 'collect-api.mjs missing expected blank-filter catalog request');
  } else if (new RegExp(`\\b${blankMatch[1]}\\.classroomTime\\b`).test(collectSrc)) {
    fail('blank-filter', `collect-api.mjs must not read ${blankMatch[1]}.classroomTime from blank-filter query`);
  }

  // 3. run-collect.sh dependency preflight includes every local module transitively imported by runner entrypoints.
  const runnerSrc = read('run-collect.sh');
  const preflightMatch = runnerSrc.match(/for\s+file\s+in\s+([^;]+);\s*do/);
  if (!preflightMatch) {
    fail('runner-preflight', 'run-collect.sh missing dependency preflight loop');
  } else {
    const listed = new Set(preflightMatch[1].trim().split(/\s+/));
    for (const dep of collectLocalImports(root, RUNNER_ENTRYPOINTS)) {
      if (!listed.has(dep)) fail('runner-preflight', `run-collect.sh preflight is missing required module: ${dep}`);
    }
  }

  // 4. site/bell-schedule.mjs is the sole bell-schedule source; term.json must not store clock times.
  for (const termPath of ['data/semester/term.json', 'data/dataset/term.json']) {
    const full = path.join(root, termPath);
    if (!existsSync(full)) continue;
    const term = JSON.parse(readFileSync(full, 'utf8'));
    for (const key of FORBIDDEN_TERM_KEYS) {
      if (key in term) fail('bell-schedule', `${termPath} must not contain "${key}"; edit site/bell-schedule.mjs instead`);
    }
  }
  for (const rel of walkFiles(root, 'site', f => /\.(?:m?js)$/.test(f) && f !== 'site/bell-schedule.mjs')) {
    if (/\b(?:export\s+)?(?:const|let|var)\s+BELL_SCHEDULE\b/.test(read(rel))) {
      fail('bell-schedule', `${rel} redeclares BELL_SCHEDULE; import from ./bell-schedule.mjs`);
    }
  }

  // 5. Build asset and Cache-Control header parity.
  const buildSrc = read('scripts/build-site.mjs');
  const assetsMatch = buildSrc.match(/const\s+assets\s*=\s*\[([^\]]+)\]/);
  if (!assetsMatch) {
    fail('cache-headers', 'scripts/build-site.mjs missing assets array');
  } else {
    const assets = [...assetsMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1]);
    const expectedNoCache = ['/', '/dataset.json', '/semester-model.mjs', ...assets.map(a => `/${a}`)];
    const headerSources = [['scripts/build-site.mjs', buildSrc.replaceAll('\\n', '\n')]];
    const distHeaders = path.join(root, 'dist', '_headers');
    if (existsSync(distHeaders)) headerSources.push(['dist/_headers', readFileSync(distHeaders, 'utf8')]);
    for (const [label, text] of headerSources) {
      for (const route of expectedNoCache) {
        const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`^${escaped}\\n\\s+Cache-Control:\\s*no-cache$`, 'm').test(text)) {
          fail('cache-headers', `${label} missing "Cache-Control: no-cache" rule for ${route}`);
        }
      }
      for (const prefix of ['/data/*', '/fonts/*']) {
        const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`^${escaped}\\n\\s+Cache-Control:.*immutable`, 'm').test(text)) {
          fail('cache-headers', `${label} missing immutable Cache-Control rule for ${prefix}`);
        }
      }
      if (!text.includes('X-Content-Type-Options: nosniff')) fail('cache-headers', `${label} missing nosniff header`);
      if (!text.includes('Referrer-Policy: same-origin')) fail('cache-headers', `${label} missing Referrer-Policy header`);
    }
  }

  // 6. Network bind policy: LAN preview on 0.0.0.0, auth daemon loopback by default, no public CDP.
  if (!/server\.listen\(\s*port\s*,\s*['"]0\.0\.0\.0['"]/.test(read('scripts/serve-site.mjs'))) {
    fail('bind-policy', 'scripts/serve-site.mjs must bind 0.0.0.0 for LAN preview');
  }
  if (!/ROOMGAP_AUTH_LISTEN\s*\|\|\s*['"]127\.0\.0\.1['"]/.test(read('auth-daemon.mjs'))) {
    fail('bind-policy', 'auth-daemon.mjs must default ROOMGAP_AUTH_LISTEN to 127.0.0.1');
  }
  if (/remote-debugging-address=0\.0\.0\.0/.test(read('login-bridge.mjs'))) {
    fail('bind-policy', 'login-bridge.mjs must not expose CDP on 0.0.0.0');
  }

  // 7. Browser storage & secret hygiene.
  for (const rel of walkFiles(root, 'site', f => /\.(?:m?js|html)$/.test(f))) {
    const src = read(rel);
    if (/\b(?:ANALYTICS_ADMIN_TOKEN|ROOMGAP_AUTH_TOKEN)\b/.test(src)) {
      fail('secret-hygiene', `${rel} must not reference server secret environment variable names`);
    }
    if (/\bsessionStorage\b/.test(src)) {
      fail('storage-policy', `${rel} must not use sessionStorage`);
    }
    for (const match of src.matchAll(/\blocalStorage\.(?:getItem|setItem|removeItem)\(\s*([^)]+)\)/g)) {
      const literal = match[1].trim().match(/^['"]([^'"]+)['"](?:\s*,|$)/);
      if (!literal || !ALLOWED_STORAGE_KEYS.has(literal[1])) {
        fail('storage-policy', `${rel} uses non-allowlisted localStorage key: ${match[1].trim()}`);
      }
    }
  }

  // 8. Sequential D1 migration filenames.
  const migrations = walkFiles(root, 'migrations', f => f.endsWith('.sql')).map(f => path.posix.basename(f)).sort();
  migrations.forEach((name, idx) => {
    const match = name.match(/^(\d{4})_[a-z0-9_]+\.sql$/);
    if (!match || Number(match[1]) !== idx + 1) {
      fail('migrations', `migrations/${name} must use sequential 4-digit prefix ${String(idx + 1).padStart(4, '0')}_*.sql`);
    }
  });

  // 9. deploy/roomgap.env.example variables must exist in runtime code.
  const envExample = path.join(root, 'deploy', 'roomgap.env.example');
  if (existsSync(envExample)) {
    const runtimeFiles = [
      ...listRuntimeModules(root),
      'run-collect.sh',
      'run-collect.ps1',
      'run-web.ps1',
    ].filter(rel => existsSync(path.join(root, rel)));
    const runtimeCorpus = runtimeFiles.map(read).join('\n');
    const exampleVars = new Set(
      [...readFileSync(envExample, 'utf8').matchAll(/^[#\s]*(ROOMGAP_[A-Z0-9_]+)=/gm)].map(m => m[1])
    );
    for (const name of exampleVars) {
      if (!new RegExp(`\\b${name}\\b`).test(runtimeCorpus)) {
        fail('env-example', `deploy/roomgap.env.example defines unused variable ${name}`);
      }
    }
  }

  // 10. Every *.test.mjs file must be wired into package.json test scripts.
  const pkg = JSON.parse(read('package.json'));
  const testScripts = Object.entries(pkg.scripts || {})
    .filter(([k]) => k === 'test' || k.startsWith('test:'))
    .map(([, v]) => v)
    .join('\n');
  const testFiles = [
    ...readdirSync(root, {withFileTypes: true}).filter(e => e.isFile() && e.name.endsWith('.test.mjs')).map(e => e.name),
    ...walkFiles(root, 'tests', f => f.endsWith('.test.mjs')),
  ].sort();
  for (const rel of testFiles) {
    if (!testScripts.includes(rel)) {
      fail('test-registry', `${rel} is not included in any package.json test script`);
    }
  }

  // 11. Tracked secret files & hardcoded Bark keys (when inside a git worktree).
  if (existsSync(path.join(root, '.git'))) {
    for (const rel of gitFiles(root)) {
      for (const pattern of FORBIDDEN_TRACKED_PATTERNS) {
        if (pattern.test(rel)) fail('tracked-secret', `forbidden tracked path: ${rel}`);
      }
      if (rel.startsWith('data/dataset/') || rel.startsWith('data/semester/')) continue;
      const ext = path.extname(rel);
      if (!TEXT_EXTENSIONS.has(ext) && rel !== 'package.json') continue;
      const full = path.join(root, rel);
      if (!existsSync(full) || !statSync(full).isFile()) continue;
      const content = readFileSync(full, 'utf8');
      for (const m of content.matchAll(/https:\/\/api\.day\.app\/([A-Za-z0-9_-]+)/g)) {
        if (!/^(?:YOUR_DEVICE_KEY|example|test|placeholder|dummy)/i.test(m[1])) {
          fail('secret-hygiene', `${rel} contains a non-placeholder Bark device URL`);
        }
      }
    }
  }

  return errors;
}

export function checkFormattingAndSyntax(root = DEFAULT_ROOT) {
  const errors = [];
  const fail = (rule, detail) => errors.push(`[${rule}] ${detail}`);

  // Syntax check all JS/MJS runtime and test files.
  const jsFiles = [
    ...listRuntimeModules(root),
    ...walkFiles(root, 'tests', f => f.endsWith('.mjs')),
  ];
  for (const rel of [...new Set(jsFiles)].sort()) {
    try {
      execFileSync(process.execPath, ['--check', path.join(root, rel)], {stdio: 'pipe'});
    } catch (error) {
      fail('syntax', `${rel}: ${(error.stderr || error.message).toString().trim()}`);
    }
  }
  if (process.platform !== 'win32' && existsSync(path.join(root, 'run-collect.sh'))) {
    try {
      execFileSync('bash', ['-n', path.join(root, 'run-collect.sh')], {stdio: 'pipe'});
    } catch (error) {
      fail('syntax', `run-collect.sh: ${(error.stderr || error.message).toString().trim()}`);
    }
  }

  // Line endings, trailing newline, trailing whitespace on tracked text files.
  if (existsSync(path.join(root, '.git'))) {
    for (const rel of gitFiles(root)) {
      if (rel.startsWith('data/dataset/') || rel.startsWith('data/semester/') || TRAILING_WS_EXEMPT.has(rel)) continue;
      const ext = path.extname(rel);
      if (!TEXT_EXTENSIONS.has(ext)) continue;
      const full = path.join(root, rel);
      if (!existsSync(full) || !statSync(full).isFile()) continue;
      const content = readFileSync(full, 'utf8');
      if (content.includes('\r')) fail('format', `${rel} contains CR/CRLF line endings; expected LF`);
      if (content.length > 0 && !content.endsWith('\n')) fail('format', `${rel} missing trailing newline`);
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (/[ \t]+$/.test(lines[i])) {
          fail('format', `${rel}:${i + 1} has trailing whitespace`);
          break;
        }
      }
    }
  }

  return errors;
}

export function checkDocLinks(root = DEFAULT_ROOT) {
  const errors = [];
  const fail = (rule, detail) => errors.push(`[${rule}] ${detail}`);
  const mdFiles = existsSync(path.join(root, '.git'))
    ? gitFiles(root).filter(f => f.endsWith('.md'))
    : walkFiles(root, '', f => f.endsWith('.md') && !f.startsWith('node_modules/') && !f.startsWith('.git/'));

  const headingCache = new Map();
  const headingsOf = file => {
    if (!headingCache.has(file)) headingCache.set(file, collectHeadings(readFileSync(file, 'utf8')));
    return headingCache.get(file);
  };

  for (const rel of mdFiles) {
    const full = path.join(root, rel);
    if (!existsSync(full)) continue;
    const text = readFileSync(full, 'utf8');
    let inFence = false;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line.trim())) { inFence = !inFence; continue; }
      // Flag stale private/Tailscale IPv4 literals in docs (loopback 127.0.0.1 is allowed).
      for (const m of line.matchAll(/\b((?:192\.168|10\.\d+|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+)\b/g)) {
        fail('doc-stale-ip', `${rel}:${i + 1} contains hardcoded private IP ${m[1]}`);
      }
      if (inFence) continue;
      const stripped = line.replace(/`[^`]*`/g, '');
      for (const m of stripped.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        const rawTarget = m[1];
        if (/^(?:https?:|mailto:|tel:|data:|file:)/i.test(rawTarget)) continue;
        const [filePart, anchorPart] = rawTarget.split('#');
        const targetFull = filePart ? path.resolve(path.dirname(full), decodeURIComponent(filePart)) : full;
        if (!existsSync(targetFull)) {
          fail('doc-link', `${rel}:${i + 1} broken link "${rawTarget}"`);
          continue;
        }
        if (anchorPart && targetFull.endsWith('.md')) {
          const anchor = decodeURIComponent(anchorPart).toLowerCase();
          if (!headingsOf(targetFull).has(anchor)) {
            fail('doc-link', `${rel}:${i + 1} broken anchor "#${anchorPart}" in "${filePart || rel}"`);
          }
        }
      }
    }
  }

  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2));
  const checkDocs = args.has('--docs');
  const errors = checkDocs
    ? checkDocLinks(DEFAULT_ROOT)
    : [...checkCodeInvariants(DEFAULT_ROOT), ...checkFormattingAndSyntax(DEFAULT_ROOT)];
  if (errors.length) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ok: true, mode: checkDocs ? 'docs' : 'code'}));
  }
}
