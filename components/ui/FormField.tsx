interface FormFieldProps {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
  hint?: string;
}

export default function FormField({ label, required, error, children, hint }: FormFieldProps) {
  return (
    <div>
      <label className="field-label">
        {label}
        {required && <span className="text-ink-rose ml-0.5">*</span>}
      </label>
      {children}
      {hint && !error && <p className="field-hint">{hint}</p>}
      {error && <p className="text-xs text-ink-rose mt-1.5">{error}</p>}
    </div>
  );
}

/** The app's text field (see .input in globals.css). */
export const inputClass = "input";

export const selectClass = "input";
