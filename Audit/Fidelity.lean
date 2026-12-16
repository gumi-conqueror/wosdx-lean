/-!
# Fidelity samples

`run.mjs` calls the real TypeScript functions on sampled inputs and writes one `Check`
for each call into `Audit/Gen/<Target>Fidelity.lean`. `report` compares each result
with the generated model and prints lines that `run.mjs` reads.
-/
namespace Audit

structure Check where
  label : String
  model : Except String Int
  typescript : Except String Int

/-- The model stops with these errors where it makes no claim about JavaScript. -/
def outsideModel (e : String) : Bool := e.startsWith "inexact" || e.startsWith "unmodeled"

inductive Verdict where
  | agree
  | outside
  | disagree
  deriving BEq

def verdict (c : Check) : Verdict :=
  match c.model, c.typescript with
  | .ok a, .ok b => if a == b then .agree else .disagree
  | .error e, .error f => if e == f then .agree else if outsideModel e then .outside else .disagree
  | .error e, .ok _ => if outsideModel e then .outside else .disagree
  | .ok _, .error _ => .disagree

def render : Except String Int → String
  | .ok v => s!"ok {v}"
  | .error e => s!"error {e}"

def report (target : String) (checks : List Check) : IO Unit := do
  let count (v : Verdict) := (checks.filter (verdict · == v)).length
  IO.println s!"FIDELITY {target} agree={count .agree} outside={count .outside} disagree={count .disagree}"
  for c in (checks.filter (verdict · == .disagree)).take 10 do
    IO.println s!"DISAGREE {c.label}: model {render c.model}, TypeScript {render c.typescript}"
  for c in (checks.filter (verdict · == .outside)).take 5 do
    IO.println s!"OUTSIDE {c.label}: model {render c.model}, TypeScript {render c.typescript}"

end Audit
