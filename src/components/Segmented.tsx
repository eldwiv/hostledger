/** A radio group styled as a segmented control; arrow keys move between options. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            let j = -1;
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % options.length;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + options.length) % options.length;
            if (j >= 0) {
              e.preventDefault();
              onChange(options[j].value);
              const btns = (e.currentTarget.parentElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button');
              btns[j]?.focus();
            }
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
