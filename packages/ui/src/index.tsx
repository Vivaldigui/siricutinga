import { Slot } from "@radix-ui/react-slot";
import clsx from "clsx";
import type { ButtonHTMLAttributes, PropsWithChildren } from "react";

export function Button({
  asChild,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return <Component className={clsx("ui-button", className)} {...props} />;
}

export function Card({ className, children }: PropsWithChildren<{ className?: string }>) {
  return <section className={clsx("ui-card", className)}>{children}</section>;
}

export function Badge({ tone = "neutral", children }: PropsWithChildren<{ tone?: string }>) {
  return <span className={`ui-badge ui-badge-${tone}`}>{children}</span>;
}
