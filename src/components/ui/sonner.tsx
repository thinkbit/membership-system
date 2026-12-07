"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";

// shadcn/ui sonner wrapper. Uses the app's CSS variables so toasts match the theme.
// (The upstream version reads the theme from next-themes; this app is light-only for now.)
function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="light"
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
