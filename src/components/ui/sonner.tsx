"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";

// shadcn/ui sonner wrapper. Uses the app's CSS variables so toasts match the theme in light and
// dark mode ("system" follows the same device setting as the theme script when nothing is chosen;
// the colours come from the tokens either way).
function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="system"
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
}

export { Toaster };
