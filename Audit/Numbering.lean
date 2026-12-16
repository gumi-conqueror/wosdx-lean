import Audit.Gen.Numbering
import Audit.Lemmas

/-!
# Numbering laws

Statements about `src/core/formats/numbering.ts` in core. `run.mjs` generates the
definitions in `Audit/Gen/Numbering.lean` from the TypeScript source before each run.
Entries into the restricted cycle from outside it follow the approved BMHelper table in
core's `tests/algorithm/numbering.test.ts`. No law here covers them.
-/

namespace Numbering
open Audit

set_option maxHeartbeats 4000000 in
/-- In the restricted cycle 00–FF, a step and the opposite step return to the start,
for every step that `stepId` accepts. -/
theorem restricted_step_roundtrip (id d : Int)
    (h0 : 0 ≤ id) (hh : id / 36 ≤ 15) (hl : id % 36 ≤ 15)
    (hd1 : -9007199254740991 ≤ d) (hd2 : d ≤ 9007199254740991) :
    (stepId id d .restricted >>= fun r => stepId r (-d) .restricted) = .ok id := by
  unfold stepId stepId.go
  by_cases hz : d = 0
  · subst hz
    simp (disch := omega) [validId, Js.isSafe, ok_bind, error_bind, ite_bind, pure_ok, if_pos, if_neg]
  by_cases hp : 0 < d
  all_goals
    simp (config := { maxSteps := 2000000 }) (disch := omega) only [validId, wrap, Js.add, Js.sub,
      Js.mul, Js.mod, Js.floorDiv, Js.exact, Js.isSafe, Js.sign, ok_bind, error_bind, ite_bind,
      pure_ok, if_pos, if_neg, Bool.not_true, Bool.false_or, Bool.or_false, Bool.or_eq_true,
      Bool.not_eq_true', decide_eq_true_eq, decide_eq_false_iff_not, beq_iff_eq, Int.neg_neg]
  all_goals simp only [reduceCtorEq, ↓reduceIte]
  all_goals split <;> simp only [Except.ok.injEq] <;> omega

set_option maxHeartbeats 4000000 in
/-- In extended numbering, a step and the opposite step return to the start, for all
1296 numbers and every step that `stepId` accepts. The audit found a precision loss
near 2^53 here: see Findings in README.md. -/
theorem extended_step_roundtrip (id d : Int) (h0 : 0 ≤ id) (h1 : id < 1296)
    (hd1 : -9007199254740991 ≤ d) (hd2 : d ≤ 9007199254740991) :
    (stepId id d .extended >>= fun r => stepId r (-d) .extended) = .ok id := by
  unfold stepId stepId.go
  by_cases hp : 0 ≤ d
  all_goals
    simp (config := { maxSteps := 2000000 }) (disch := omega) only [validId, wrap, Js.add, Js.sub,
      Js.mul, Js.mod, Js.floorDiv, Js.exact, Js.isSafe, Js.sign, ok_bind, error_bind, ite_bind,
      pure_ok, if_pos, if_neg, Bool.not_true, Bool.false_or, Bool.or_false, Bool.or_eq_true,
      Bool.not_eq_true', decide_eq_true_eq, decide_eq_false_iff_not, beq_iff_eq, Int.neg_neg,
      reduceCtorEq, ↓reduceIte, beq_self_eq_true]
  all_goals try simp only [reduceCtorEq, ↓reduceIte]
  all_goals (repeat' split) <;> (try simp only [Except.ok.injEq]) <;> omega

end Numbering
