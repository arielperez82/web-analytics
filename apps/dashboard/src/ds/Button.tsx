import type { ReactNode, Ref } from "react";

export type ButtonProps = {
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly type?: "button" | "submit";
  readonly label?: string;
  readonly ref?: Ref<HTMLButtonElement>;
};

export const Button = ({ children, onClick, pressed, disabled, type = "button", label, ref }: ButtonProps) => (
  <button
    ref={ref}
    type={type}
    className="ds-btn"
    aria-pressed={pressed}
    aria-label={label}
    disabled={disabled}
    onClick={onClick}
  >
    {children}
  </button>
);
