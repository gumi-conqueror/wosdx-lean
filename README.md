# wosdx-lean

A Lean 4 audit of [woslicer-dx](https://github.com/gumi-conqueror/woslicer-dx). `run.mjs` translates
some pure integer functions of the core repository from TypeScript to Lean. Then it checks two
things:

- The Lean model gives the same results as the TypeScript code on sampled inputs.
- The hand-written theorems about the model are true.

The TypeScript source in core stays the only source. The Lean model is a build product, and each
run makes it again.

The dependency goes in one direction. This repository reads a core checkout and never writes to
it. Core does not refer to this repository, and core contributors do not need Lean.

## Requirements

- [elan](https://github.com/leanprover/elan). The file `lean-toolchain` sets Lean 4.37.0. The
  project uses no Mathlib and no other Lean package, so it builds offline after elan installs the
  toolchain.
- Node.js 26 or later.
- A checkout of the core repository. The default location is `../core`.

## Run the audit

    npm ci
    node run.mjs [--core <checkout>] [--samples <count>] [--seed <number>] [--tag]

- `--core`: the core checkout to audit. The default is `../core`. It can be any branch or
  worktree.
- `--samples`: the number of sampled calls for each function. The default is 400. A function with
  fewer argument combinations gets all of them.
- `--seed`: the seed of the random samples. The default is 1, so two runs on the same code use
  the same samples.
- `--tag`: after a PASS, give this repository the release tag of the core checkout. See
  [Tags](#tags).

The first run took about 90 s on the test machine. Most of that time goes to the proof of
`restricted_step_roundtrip`. Lake keeps the build, so a later run on unchanged code takes about
3 s.

The exit code is:

- 0: PASS.
- 1: FAIL. A sample or a theorem failed.
- 2: STALE. Nothing failed, but the audit did not check a target.
- 3: the audit could not run, for example because it found no core checkout.

## Read the result

A run that passes prints:

    Lean audit of /src/core @ 1a2b3c4 (dev)

    Numbering  src/core/formats/numbering.ts
      model    validId, wrap, stepId, markerNextId
      samples  595 agree, 0 outside the model, 0 disagree
      building 2 theorems (a cold build can take a few minutes)
      proved   restricted_step_roundtrip
      proved   extended_step_roundtrip

    PASS

- `model`: the functions that the extractor translated.
- `samples`: the audit calls the real TypeScript and the Lean model with the same inputs. `agree`
  counts equal results. `outside the model` counts inputs where the model makes no claim, for
  example an intermediate value outside ±2^53. `disagree` counts different results.
- `proved`: Lean accepted the proof, and the proof uses only the three standard axioms
  `propext`, `Classical.choice` and `Quot.sound`. A `sorry` or an added `axiom` makes the
  theorem fail.

| Output | Cause | Action |
|---|---|---|
| `STALE model: … unsupported …` | The core code uses a form that the extractor does not translate. | Extend `extract.mjs`, or remove the theorems of the target. Do not change core for the audit. |
| `FAIL samples` | The Lean model and the TypeScript code give different results. `extract.mjs` or `Audit/Js.lean` is wrong. | Correct `extract.mjs` or `Audit/Js.lean`. |
| `FAIL theorem <name>` | The theorem is false for the current model, or its proof does not work any more. | Read [When a theorem fails](#when-a-theorem-fails). |
| `OUTSIDE` lines | Samples where the model makes no claim. | Check if the TypeScript result depends on floating-point rounding for these inputs. |

## When a theorem fails

If the samples agree, first assume that the model agrees with the code. Then the failure has one
of three causes:

1. A regression: the behavior of core is wrong. Correct it in core with an ordinary core test.
   Take the expected values from hand calculations, as the core rules require. Do not refer to
   this repository in that change.
2. An intended change: the statement of the theorem is out of date. Change or remove the theorem.
   Git keeps the old version.
3. A broken proof: the behavior did not change, but the code structure did. Correct the proof when
   you have time. The failure does not block a core release.

`lake build Audit.<Target>` shows the full Lean messages. To find the cause, test a suspect input
in core, or evaluate the model in Lean with `#eval`.

## Tags

The tags of this repository follow the release tags of core. The tag `v2.0.0-rc.1` marks the
commit of this repository whose audit passed on core `v2.0.0-rc.1`.

After a core release, run the audit on the release tag with `--tag`, then push the new tag:

    git -C ../core worktree add --detach ../core-release v2.0.0-rc.1
    node run.mjs --core ../core-release --tag
    git push origin v2.0.0-rc.1
    git -C ../core worktree remove ../core-release

`--tag` stops before the audit when the core checkout is not at a release tag, when the target
sources differ from the tag, or when this repository has uncommitted changes. A FAIL or STALE
result makes no tag. If a later commit of this repository passes on that release, tag that commit.

## Trusted base

Lean checks the proofs. Lean does not check these items, and each result depends on them:

- `Audit/Js.lean`, the JavaScript number model. Each rule in the file gives its reason.
- `extract.mjs`. Nothing proves the translator. The samples of each run check it on a set of
  inputs.
- The statement of each theorem. Lean proves the statement as written. If the statement is too
  narrow or wrong, Lean cannot find that.
- The version. A result applies only to the core commit and the working tree of that run.

## Add a target

1. Add an entry to `targets.json`. The key is the Lean namespace and the name of the theorem
   file. `source` is the path in the core checkout. `functions` lists the functions to
   translate, each callee before its callers. `fuel` is optional. It limits the recursion depth
   of a function that calls itself. The default is 4.
2. Run `node run.mjs`. STALE means that the code is outside the subset that the extractor
   translates. The header of `extract.mjs` describes the subset. Extend the extractor. If a new
   operation needs a number rule, add the rule and its reason to `Audit/Js.lean`.
3. Write the theorems in `Audit/<Target>.lean`. Import `Audit.Gen.<Target>` and `Audit.Lemmas`.
   Put the theorems in `namespace <Target>`.

The samples call only the exported functions. The source file of a target with samples must
import no other module.

## Files

- `run.mjs`: the audit.
- `extract.mjs`: the translator from a TypeScript subset to Lean.
- `targets.json`: the source files and the functions to translate.
- `Audit/Js.lean`: the JavaScript number model.
- `Audit/Lemmas.lean`: rewrite rules for the proofs. Lean proves each rule.
- `Audit/Fidelity.lean`: the comparison of the samples.
- `Audit/<Target>.lean`: the theorems about one target.
- `Audit/Gen/`: the models, samples and axiom checks that each run writes. Git ignores this
  folder.

## Findings

| Date | Finding | Correction in core |
|---|---|---|
| 2026-12-16 | Extended numbering added the step before it reduced the step. Near 2^53 the sum was not exact: `stepId(2, 2 ** 53 - 1, 'extended')` returned 608 instead of 609. | `stepId` reduces the step first. The test "extended numbering stays exact at the largest accepted step" covers the correction. |

## License

The MIT License: see [LICENSE](LICENSE).
