/-! Rewrite rules for proofs about generated code. Lean proves each rule. -/
namespace Audit

theorem ok_bind {ε α β} (v : α) (f : α → Except ε β) : (Except.ok v >>= f) = f v := rfl

theorem error_bind {ε α β} (e : ε) (f : α → Except ε β) :
    (Except.error e >>= f) = Except.error e := rfl

theorem ite_bind {ε α β} (c : Prop) [Decidable c] (a b : Except ε α) (f : α → Except ε β) :
    ((if c then a else b) >>= f) = (if c then a >>= f else b >>= f) := by
  split <;> rfl

theorem pure_ok {ε α} (v : α) : (pure v : Except ε α) = .ok v := rfl

end Audit
