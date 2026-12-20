// One row of five tappable stars (1 to 5) with a visible question above it. Used by both rating forms.
export default function Stars({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div>
      <p className="text-sm font-semibold">{label}</p>
      <div className="flex gap-1" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${label}: ${n} star${n > 1 ? 's' : ''}`} className="text-3xl leading-none" style={{ color: n <= value ? 'var(--ye)' : 'var(--mu)' }} onClick={() => onChange(n)}>★</button>
        ))}
      </div>
    </div>
  )
}
