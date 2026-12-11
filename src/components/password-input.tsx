"use client";

import { Eye, EyeOff } from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  useEffect,
  useRef,
  useState,
} from "react";

import { cn } from "@/lib/utils";

type PasswordInputProps = Omit<ComponentPropsWithoutRef<"input">, "type"> & {
  id: string;
};

/**
 * A password field with a show/hide button. The button is type="button" so
 * it never submits the form, and the input keeps its autoComplete value so
 * password managers still recognize it. Submitting the form hides the
 * password again, so it isn't left on screen after a failed attempt.
 */
export function PasswordInput({ className, ...inputProps }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const hide = () => setVisible(false);
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, []);

  return (
    <div className="relative">
      <input
        {...inputProps}
        ref={inputRef}
        type={visible ? "text" : "password"}
        className={cn(className, "pr-12")}
      />
      <button
        type="button"
        aria-pressed={visible}
        aria-controls={inputProps.id}
        onClick={() => setVisible(!visible)}
        className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        {/* A fixed name, with aria-pressed carrying the on/off state, as the
            ARIA toggle-button pattern asks. Visually hidden text instead of
            aria-label, so a lookup by the field's "Password" label doesn't
            also match this button. */}
        <span className="sr-only">Show password</span>
        {visible ? (
          <EyeOff aria-hidden="true" className="h-5 w-5" />
        ) : (
          <Eye aria-hidden="true" className="h-5 w-5" />
        )}
      </button>
    </div>
  );
}
