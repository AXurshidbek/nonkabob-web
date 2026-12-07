import * as M from "@radix-ui/react-dropdown-menu";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const DropdownMenu = M.Root;
export const DropdownTrigger = M.Trigger;

export function DropdownContent({ className, children, align = "end", ...props }: ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        className={cn("z-50 min-w-44 rounded-lg border border-line bg-surface p-1 shadow-pop", className)}
        {...props}
      >
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function DropdownItem({ className, icon, children, danger, ...props }: ComponentProps<typeof M.Item> & {
  icon?: ReactNode; danger?: boolean;
}) {
  return (
    <M.Item
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink outline-none data-[highlighted]:bg-canvas data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:text-muted",
        danger && "text-danger-600 [&_svg]:text-danger-600",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </M.Item>
  );
}

export function DropdownLabel({ children }: { children: ReactNode }) {
  return <M.Label className="px-2.5 py-1 text-[11px] font-semibold tracking-wide text-muted uppercase">{children}</M.Label>;
}

export function DropdownSeparator() {
  return <M.Separator className="my-1 h-px bg-line" />;
}
