// Lean audit of woslicer-dx core. See README.md.
// Usage: node run.mjs [--core <checkout>] [--samples <count>] [--seed <number>] [--tag]
// Exit code: 0 pass, 1 fail, 2 stale (nothing failed, but a target was not checked),
// 3 the audit could not run. The audit reads core and never writes to it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { extract, leanName, leanString, Unsupported } from './extract.mjs';

const USAGE = 'Usage: node run.mjs [--core <checkout>] [--samples <count>] [--seed <number>] [--tag]';
const STANDARD_AXIOMS = new Set(['propext', 'Classical.choice', 'Quot.sound']);
const SEVERITY = ['pass', 'stale', 'fail'];
const here = dirname(fileURLToPath(import.meta.url));
const gen = join(here, 'Audit', 'Gen');
const opts = options();
const core = opts.core;

main().catch((error) => stop(error?.stack ?? String(error)));

async function main() {
  if (!existsSync(join(core, 'package.json'))) stop(`No core checkout at ${core}. Give its path with --core.`);
  const targets = JSON.parse(readFileSync(join(here, 'targets.json'), 'utf8'));
  const release = opts.tag ? releaseTag(targets) : '';
  mkdirSync(gen, { recursive: true });
  const head = git('rev-parse', '--short', 'HEAD');
  const branch = git('branch', '--show-current') || 'detached';
  console.log(`Lean audit of ${core} ${head ? `@ ${head} (${branch})` : '(not a git checkout)'}`);
  let state = 'pass';
  for (const [module, target] of Object.entries(targets)) state = worse(state, await audit(module, target));
  console.log({ pass: '\nPASS', fail: '\nFAIL', stale: '\nSTALE: a target was not checked' }[state]);
  if (release && state === 'pass') tagRelease(release, head);
  else if (release) console.log(`No tag: ${release} needs a PASS.`);
  process.exit({ pass: 0, fail: 1, stale: 2 }[state]);
}

// A tag of this repository names the core release that its audit passed on. The conditions are
// checked before the audit, so that a long run does not end without the tag.
function releaseTag(targets) {
  const tag = git('describe', '--tags', '--exact-match', '--match', 'v[0-9]*', 'HEAD');
  if (!tag) stop('--tag needs a core checkout at a release tag, such as v2.0.0-rc.1.');
  const sources = Object.values(targets).map((target) => target.source);
  if (git('status', '--porcelain', '--', ...sources)) stop(`--tag needs the target sources of ${tag} without changes.`);
  if (gitIn(here, 'status', '--porcelain')) stop('--tag needs a checkout of this repository without changes.');
  const tagged = gitIn(here, 'rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`);
  if (tagged && tagged !== gitIn(here, 'rev-parse', 'HEAD')) stop(`This repository has ${tag} at another commit.`);
  return tag;
}

function tagRelease(tag, coreHead) {
  if (gitIn(here, 'tag', '--list', tag)) return console.log(`${tag} is already on this commit.`);
  const message = `Lean audit of woslicer-dx ${tag} (${coreHead}): PASS`;
  const p = spawnSync('git', ['-C', here, 'tag', '--annotate', tag, '--message', message], { encoding: 'utf8' });
  if (p.status !== 0) stop(`Cannot tag ${tag}: ${p.stderr.trim()}`);
  console.log(`Tagged ${tag}. Push it with: git push origin ${tag}`);
}

function options() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        core: { type: 'string', default: join(here, '..', 'core') },
        samples: { type: 'string', default: '400' },
        seed: { type: 'string', default: '1' },
        tag: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    stop(`${error.message}\n${USAGE}`);
  }
  const samples = Number(values.samples);
  const seed = Number(values.seed);
  if (!Number.isInteger(samples) || samples < 1 || !Number.isInteger(seed))
    stop(`--samples takes a positive integer and --seed an integer.\n${USAGE}`);
  return { core: resolve(values.core), samples, seed, tag: values.tag };
}

function stop(message) {
  console.error(message);
  process.exit(3);
}

async function audit(module, target) {
  console.log(`\n${module}  ${target.source}`);
  let state = 'pass';
  const note = (line) => console.log(`  ${line}`);
  const stale = (line) => (note(`STALE    ${line}`), (state = worse(state, 'stale')));
  const fail = (line) => (note(`FAIL     ${line}`), (state = 'fail'));

  if (git('status', '--porcelain', '--', target.source)) note('note     the source has uncommitted changes');
  const modelFile = join(gen, `${module}.lean`);
  let text, model;
  try {
    text = readFileSync(join(core, target.source), 'utf8');
    model = extract(ts, { file: target.source, text, module, functions: target.functions, fuel: target.fuel });
  } catch (error) {
    if (!(error instanceof Unsupported) && error.code !== 'ENOENT') throw error;
    // Never check theorems or samples against an old model.
    for (const kind of ['', 'Fidelity', 'Axioms']) rmSync(join(gen, `${module}${kind}.lean`), { force: true });
    stale(`model: ${error.message}`);
    return state;
  }
  writeFileSync(modelFile, model.lean);
  const built = lake('build', `Audit.Gen.${module}`, 'Audit.Fidelity');
  if (!built.ok) {
    fail(`model: the extractor wrote Lean that does not compile\n${errors(built.out)}`);
    return state;
  }
  note(`model    ${target.functions.join(', ')}`);

  // Fidelity: the model must give the result of the real TypeScript on sampled inputs.
  let cases;
  try {
    cases = await sample(text, target.source, model);
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    stale(`samples: ${error.message}`);
  }
  if (cases) {
    const file = join(gen, `${module}Fidelity.lean`);
    writeFileSync(file, fidelityLean(module, target.source, cases));
    const run = lake('env', 'lean', file);
    const counts = run.out.match(/FIDELITY \S+ agree=(\d+) outside=(\d+) disagree=(\d+)/);
    if (!run.ok || !counts) fail(`samples: the check did not run\n${errors(run.out)}`);
    else {
      const [agree, outside, disagree] = counts.slice(1).map(Number);
      note(`samples  ${agree} agree, ${outside} outside the model, ${disagree} disagree`);
      for (const line of run.out.split(/\r?\n/).filter((l) => /^(DISAGREE|OUTSIDE) /.test(l)))
        note(`         ${line}`);
      if (disagree) fail('samples: the model is wrong; fix extract.mjs or Audit/Js.lean, not core');
    }
  }

  // Theorems: hand-written statements about the generated model.
  const theoremFile = join(here, 'Audit', `${module}.lean`);
  if (!existsSync(theoremFile)) {
    note('note     no theorems');
    return state;
  }
  const theorems = theoremsIn(readFileSync(theoremFile, 'utf8'));
  note(`building ${theorems.length} theorems (a cold build can take a few minutes)`);
  const build = lake('build', `Audit.${module}`);
  const broken = new Map();
  const problem = new RegExp(`^(error|warning): (?:\\.[\\\\/])*Audit[\\\\/]${module}\\.lean:(\\d+):\\d+: (.*)$`, 'gm');
  for (const [, level, line, message] of build.out.matchAll(problem)) {
    if (level === 'warning' && !/declaration uses .sorry./.test(message)) continue;
    const owner = theorems.findLast((t) => t.start <= Number(line));
    if (!owner) fail(`theorems: line ${line}: ${message}`);
    else if (!broken.has(owner.name)) broken.set(owner.name, message);
  }
  for (const [name, message] of broken) fail(`theorem ${name}: ${message}`);
  if (!build.ok && !broken.size) fail(`theorems: the build failed\n${errors(build.out)}`);

  const checked = theorems.filter((t) => !broken.has(t.name));
  if (!build.ok) {
    for (const t of checked) note(`no error ${t.name} (axioms not checked: the file has errors)`);
    return state;
  }
  const axiomsFile = join(gen, `${module}Axioms.lean`);
  const full = (t) => `${module}.${t.name}`;
  writeFileSync(axiomsFile, [`import Audit.${module}`, '', ...checked.map((t) => `#print axioms ${full(t)}`), ''].join('\n'));
  const run = lake('env', 'lean', axiomsFile);
  const lines = run.out.split(/\r?\n/);
  for (const t of checked) {
    const line = lines.find((l) => l.startsWith(`'${full(t)}' `)) ?? '';
    const listed = line.match(/depends on axioms: \[(.*)\]/);
    const axioms = listed ? listed[1].split(',').map((a) => a.trim()) : line.includes('does not depend on any axioms') ? [] : null;
    if (!axioms) fail(`theorem ${t.name}: no axiom report\n${errors(run.out)}`);
    else if (axioms.some((a) => !STANDARD_AXIOMS.has(a)))
      fail(`theorem ${t.name} depends on ${axioms.filter((a) => !STANDARD_AXIOMS.has(a)).join(', ')}`);
    else note(`proved   ${t.name}`);
  }
  return state;
}

async function sample(text, source, model) {
  const { outputText } = ts.transpileModule(text, {
    fileName: source,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  if (/^\s*(import\s|export\s.*\sfrom\s)/m.test(outputText))
    throw new Unsupported(`${source} imports other modules; the samples take a module without imports`);
  const impl = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
  const rand = mulberry32(opts.seed);
  const pool = integerPool(model.literals, rand);
  const cases = [];
  for (const sig of model.signatures.filter((s) => s.exported))
    for (const args of tuples(sig.params, pool, rand, opts.samples)) {
      const call = [leanName(sig.name), ...args.map((a, i) => leanValue(a, sig.params[i]))].join(' ');
      cases.push({ call, want: outcome(() => impl[sig.name](...args)) });
    }
  return cases;
}

// Edge values, values next to each literal of the code, and seeded random values.
function integerPool(literals, rand) {
  const big = 2 ** 53;
  const pool = [0, 1, 2, -1, -2, 2 ** 31, -(2 ** 31), big - 1, -(big - 1), big, -big];
  for (const c of literals) pool.push(c - 1, c, c + 1, -c);
  for (let i = 0; i < 24; i++) pool.push(Math.floor(rand() * 6001) - 3000);
  for (let i = 0; i < 8; i++) pool.push(Math.floor((rand() * 2 - 1) * (big - 1)));
  return [...new Set(pool)];
}

// All argument tuples when there are few, otherwise `count` different random tuples.
function tuples(params, pool, rand, count) {
  const choices = params.map((p) => (p.type === 'Int' ? pool : p.members));
  if (choices.reduce((n, c) => n * c.length, 1) <= count)
    return choices.reduce((acc, c) => acc.flatMap((t) => c.map((v) => [...t, v])), [[]]);
  const seen = new Set();
  const out = [];
  while (out.length < count) {
    const t = choices.map((c) => c[Math.floor(rand() * c.length)]);
    const key = JSON.stringify(t);
    if (!seen.has(key)) seen.add(key), out.push(t);
  }
  return out;
}

function leanValue(value, param) {
  if (param.type !== 'Int') return `.${leanName(value)}`;
  return value < 0 ? `(${value})` : `${value}`;
}

function outcome(run) {
  try {
    const v = run();
    if (typeof v === 'number' && Number.isInteger(v)) return `.ok ${v < 0 ? `(${v})` : v}`;
    return `.error ${leanString(`non-integer result ${String(v)}`)}`;
  } catch (e) {
    return `.error ${leanString(`${e?.name}: ${e?.message}`)}`;
  }
}

function fidelityLean(module, source, cases) {
  return [
    `-- Generated by run.mjs from ${source}. Do not edit.`,
    `import Audit.Gen.${module}`,
    'import Audit.Fidelity',
    '',
    `namespace ${module}`,
    '',
    `#eval Audit.report ${leanString(module)} [`,
    cases.map((c) => `  ⟨${leanString(c.call)}, ${c.call}, ${c.want}⟩`).join(',\n'),
    ']',
    '',
    `end ${module}`,
    '',
  ].join('\n');
}

// Each theorem owns its lines from its first header line (set_option … in, doc
// comment, attribute) to the next theorem, so an error maps to one theorem.
function theoremsIn(text) {
  const out = [];
  let header = null;
  let comment = false;
  text.split(/\r?\n/).forEach((line, i) => {
    const n = i + 1;
    if (comment) {
      comment = !line.includes('-/');
      return;
    }
    if (line.startsWith('/-')) {
      if (line.startsWith('/--')) header ??= n;
      comment = !line.includes('-/');
      return;
    }
    if (/^(set_option\s.*\sin|@\[.*\])\s*$/.test(line)) return void (header ??= n);
    const theorem = line.match(/^(?:private\s+)?theorem\s+([^\s(:{[]+)/);
    if (theorem) out.push({ name: theorem[1], start: header ?? n });
    if (/^\S/.test(line)) header = null;
  });
  return out;
}

function errors(out) {
  const lines = out.split(/\r?\n/);
  const first = lines.findIndex((l) => /^error/.test(l));
  return lines.slice(first < 0 ? -20 : first, (first < 0 ? lines.length : first) + 20).join('\n');
}

function worse(a, b) {
  return SEVERITY.indexOf(a) >= SEVERITY.indexOf(b) ? a : b;
}

function lake(...args) {
  const p = spawnSync('lake', args, { cwd: here, encoding: 'utf8', maxBuffer: 256 << 20 });
  if (p.error) stop(`Cannot run lake (${p.error.message}). README.md tells how to install Lean.`);
  return { ok: p.status === 0, out: `${p.stdout ?? ''}${p.stderr ?? ''}` };
}

function git(...args) {
  return gitIn(core, ...args);
}

function gitIn(dir, ...args) {
  const p = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  return p.status === 0 ? p.stdout.trim() : '';
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
