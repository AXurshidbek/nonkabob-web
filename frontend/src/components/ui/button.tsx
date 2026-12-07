import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 select-none",
  {
    variants: {
      variant: {
        primary: "bg-brand-900 text-white hover:bg-brand-800 active:bg-brand-950",
        secondary: "border border-line bg-surface text-ink hover:bg-canvas active:bg-line/60",
        ghost: "text-ink-2 hover:bg-canvas hover:text-ink",
        success: "bg-ok-600 text-white hover:bg-ok-700",
        danger: "bg-danger-600 text-white hover:bg-danger-600/90",
        "danger-outline": "border border-danger-600/30 bg-surface text-danger-600 hover:bg-danger-50",
        accent: "bg-accent-600 text-white hover:bg-accent-700",
        link: "text-brand-800 underline-offset-4 hover:underline px-0",
      },
      size: {
        xs: "h-7 rounded-md px-2 text-xs",
        sm: "h-8 rounded-md px-3 text-xs",
        md: "h-9 rounded-md px-4 text-sm",
        lg: "h-11 rounded-lg px-5 text-sm",
        xl: "h-13 rounded-lg px-6 text-base",
        icon: "size-9 rounded-md",
        "icon-sm": "size-7 rounded-md",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, disabled, children, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? "button")}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading && <Loader2 className="animate-spin" />}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";
