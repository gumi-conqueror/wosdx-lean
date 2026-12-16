/-!
# JavaScript number model

This file is the trusted base of the audit. Lean checks the proofs about this model.
Lean does not check that the model agrees with JavaScript: each rule below gives its
reason, and the fidelity samples of `run.mjs` compare the model with the real
TypeScript on sampled inputs. Samples do not prove the rules.

* Values are integers (`Int`). Code that needs fractions is outside the model:
  `Number.isInteger` is always true here, and the extractor refuses fraction literals.
* `+`, `-` and `*` give the exact result while it stays in ±2^53. float64 holds each
  integer in that range, and IEEE 754 rounds an exact result to itself. Outside the
  range, the model stops with `inexact`. It does not guess the rounding.
* `Math.floor(a / b)` with `b > 0` and `|a| + b < 2^53` gives the exact floor. The
  rounding error of `a / b` is smaller than the distance to the next integer. Lean
  divides `Int` toward −∞ when `b > 0`, as `Math.floor` does.
* `a % b` with `b > 0` is exact (the IEEE 754 remainder of two integers is exact) and
  keeps the sign of `a`, as JavaScript does.

An error that starts with `inexact` or `unmodeled` means "outside the model". All other
errors are JavaScript exceptions, written `Name: message`.
-/
namespace Js

def exact (r : Int) : Except String Int :=
  if -9007199254740992 ≤ r ∧ r ≤ 9007199254740992 then .ok r else .error "inexact"

def add (a b : Int) : Except String Int := exact (a + b)
def sub (a b : Int) : Except String Int := exact (a - b)
def mul (a b : Int) : Except String Int := exact (a * b)

def floorDiv (a b : Int) : Except String Int :=
  if 0 < b ∧ a + b < 9007199254740992 ∧ b - a < 9007199254740992 then .ok (a / b)
  else .error "unmodeled division"

def mod (a b : Int) : Except String Int :=
  if 0 < b then (if 0 ≤ a then .ok (a % b) else .ok (-((-a) % b))) else .error "unmodeled modulo"

def sign (x : Int) : Int := if 0 < x then 1 else if x < 0 then -1 else 0

def isSafe (x : Int) : Bool := decide (-9007199254740991 ≤ x ∧ x ≤ 9007199254740991)

end Js
