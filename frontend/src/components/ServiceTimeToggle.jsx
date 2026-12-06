// AM / PM choice for a service (two services can fall on the same date).
export const ServiceTimeToggle = ({ value, onChange, testid = "service-time", className = "" }) => (
  <div role="radiogroup" aria-label="Service time" className={`inline-flex overflow-hidden rounded-md border border-[#2A3550] ${className}`} data-testid={testid}>
    {["AM", "PM"].map((t) => (
      <button
        key={t} type="button" role="radio" aria-checked={value === t} onClick={() => onChange(t)} data-testid={`${testid}-${t.toLowerCase()}`}
        className={`px-4 py-2 text-sm font-semibold transition-colors ${value === t ? "bg-amber-500 text-[#090B10]" : "bg-[#0B0E14] text-slate-300 hover:text-amber-300"}`}
      >
        {t}
      </button>
    ))}
  </div>
);
