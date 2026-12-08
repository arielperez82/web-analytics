import type { ReactNode } from "react";

export type ButtonProps = {
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly type?: "button" | "submit";
  readonly label?: string;
  readonly id?: string;
};

export const Button = ({ children, onClick, pressed, disabled, type = "button", label, id }: ButtonProps) => (
  <button
    id={id}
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
