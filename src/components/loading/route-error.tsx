"use client";

import { useEffect } from "react";
import { AlertCircle, RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";

type RouteErrorProps = {
  title: string;
  description?: string;
  error: unknown;
  retry: () => void;
};

/** Body for error.tsx boundaries: a plain message (never the raw error) and a retry button. */
export function RouteError({ title, description, error, retry }: RouteErrorProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div
      role="alert"
      className="mx-auto flex w-full max-w-lg flex-col items-center rounded-xl border border-destructive/40 bg-destructive/10 px-6 py-12 text-center"
    >
      <AlertCircle aria-hidden="true" className="mb-4 size-8 text-destructive" />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {description ?? "Something went wrong while loading this page. Check your connection, then try again."}
      </p>
      <Button type="button" variant="outline" className="mt-6" onClick={() => retry()}>
        <RotateCw aria-hidden="true" />
        Try again
      </Button>
    </div>
  );
}
