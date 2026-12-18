import clsx from "clsx";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function cn(...values: Array<string | false | null | undefined>): string {
  return clsx(values);
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  /** Small amber notification dot in the corner (e.g. an update is available). */
  indicator?: boolean;
  size?: "sm" | "md";
}

export function IconButton({
  label,
  active,
  indicator,
  size = "md",
  className,
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-active={active ? "true" : "false"}
      className={cn("icon-btn no-drag relative", size === "sm" && "h-7 w-7", className)}
      {...rest}
    >
      {children}
      {indicator ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber shadow-[0_0_0_2px_var(--color-void)]"
        />
      ) : null}
    </button>
  );
}

type ButtonVariant = "primary" | "ghost" | "quiet";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export function Button({ variant = "ghost", className, children, ...rest }: ButtonProps) {
  return (
    <button type="button" className={cn("btn no-drag", `btn-${variant}`, className)} {...rest}>
      {children}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="keycap">{children}</span>;
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("skeleton align-middle", className)} />;
}

interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

export function Switch({ checked, onChange, label, description, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "no-drag flex w-full items-center justify-between gap-4 rounded-xl border border-line/70 bg-white/[0.02] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.045]",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <span className="min-w-0">
        <span className="block text-[0.8125rem] text-text">{label}</span>
        {description ? (
          <span className="mt-0.5 block text-[0.6875rem] leading-snug text-faint">
            {description}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden
        className={cn(
          "relative h-[18px] w-[32px] shrink-0 rounded-full border transition-colors",
          checked ? "border-amber/70 bg-amber/85" : "border-line bg-white/10",
        )}
      >
        <span
          className={cn(
            "absolute top-[2px] h-[12px] w-[12px] rounded-full transition-transform",
            checked ? "translate-x-[17px] bg-[#1a1206]" : "translate-x-[2px] bg-muted",
          )}
        />
      </span>
    </button>
  );
}

/**
 * The shared Slider strips the native range appearance, so the knob has to be
 * drawn explicitly — otherwise WebView2 shows a bare track with no thumb.
 */
export const SLIDER_TONE = [
  "[&_input::-webkit-slider-runnable-track]:h-1.5",
  "[&_input::-webkit-slider-thumb]:mt-[-3px]",
  "[&_input::-webkit-slider-thumb]:h-3",
  "[&_input::-webkit-slider-thumb]:w-3",
  "[&_input::-webkit-slider-thumb]:appearance-none",
  "[&_input::-webkit-slider-thumb]:rounded-full",
  "[&_input::-webkit-slider-thumb]:bg-amber",
  "[&_input::-webkit-slider-thumb]:shadow-[0_1px_3px_rgba(0,0,0,0.55)]",
  "[&_input::-moz-range-track]:h-1.5",
  "[&_input::-moz-range-thumb]:h-3",
  "[&_input::-moz-range-thumb]:w-3",
  "[&_input::-moz-range-thumb]:appearance-none",
  "[&_input::-moz-range-thumb]:rounded-full",
  "[&_input::-moz-range-thumb]:border-0",
  "[&_input::-moz-range-thumb]:bg-amber",
].join(" ");

interface SliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "onChange" | "value" | "type"
> {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Render the mono number to the right of the track (default true). */
  showValue?: boolean;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  showValue = true,
  onChange,
  formatValue,
  className,
  ...rest
}: SliderProps) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-white/10"
        {...rest}
      />
      {showValue ? (
        <span className="timecode w-12 text-right text-[0.6875rem] text-muted">
          {formatValue ? formatValue(value) : value}
        </span>
      ) : null}
    </div>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedProps<T extends string> {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  className,
}: SegmentedProps<T>) {
  return (
    <div
      role="group"
      className={cn(
        "no-drag inline-flex items-center gap-0.5 rounded-[9px] border border-line/70 bg-black/25 p-0.5",
        className,
      )}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-[7px] px-2 py-1 text-[0.6875rem] font-medium transition-colors",
            value === option.value
              ? "bg-white/10 text-text shadow-[0_0_0_1px_rgba(255,255,255,0.06)_inset]"
              : "text-faint hover:text-muted",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <label htmlFor={htmlFor} className="block">
      <span className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-faint">
          {label}
        </span>
        {hint ? <span className="text-[0.625rem] text-faint">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-[0.625rem] font-semibold uppercase tracking-[0.18em] text-faint">
      {children}
    </h3>
  );
}
