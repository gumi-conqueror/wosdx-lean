# Project rules

- This repository audits pure functions of woslicer-dx core. It reads a core checkout and never writes to it. Do not add files, scripts, CI steps or text about this repository to core.
- Read the AGENTS.md of core only when a theorem needs a rule of the product model.
- Do not change core code to make it easier to translate or to prove. Extend `extract.mjs`, or remove the target.
- When the audit finds a defect in core, correct the defect in core and add an ordinary core test. Do not refer to this repository in that change.
- Write theorems only for facts that change seldom: numbering laws, slice indexes, `.wos` and `.bmh` round trips. When core changes such a behavior on purpose, change or remove the theorem.
- Give the reason for each rule in `Audit/Js.lean`. Lean does not check these rules.
- Code, comments and commit messages are in English. A commit message is one line: `genre(module): summary`. Run `node run.mjs` before you report a change as complete, and report its exit code.
