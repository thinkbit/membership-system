"use client";

import { useState } from "react";
import { Download, ExternalLink, Loader2 } from "lucide-react";

import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";

type Props = {
  /** data: URL of the card SVG (built on the server). */
  src: string;
  width: number;
  height: number;
  /** PNG pixels per SVG unit (2 = sharp on phones and in print). */
  scale: number;
  fileName: string;
  /** Text alternative listing everything on the card and where its QR code leads. */
  alt: string;
  /** The public verify page the QR code opens. */
  verifyUrl: string;
};

/** Draws the same SVG the page shows onto a canvas and saves it as a PNG. */
async function svgToPng(src: string, width: number, height: number): Promise<Blob> {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");
  context.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode the PNG");
  return blob;
}

/**
 * The membership card as shown on screen, plus a "Download PNG" button. Both use the same SVG, so
 * the PNG matches what the member sees.
 */
export function CardView({ src, width, height, scale, fileName, alt, verifyUrl }: Props) {
  const [state, setState] = useState<"idle" | "working" | "saved" | "error">("idle");

  async function download() {
    setState("working");
    try {
      const blob = await svgToPng(src, width * scale, height * scale);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState("saved");
    } catch {
      setState("error");
    }
  }

  return (
    <figure className="space-y-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: SVG, not a remote image */}
      <img
        src={src}
        alt={alt}
        width={width}
        height={height}
        data-testid="membership-card"
        className="h-auto w-full max-w-xl rounded-[3.7%/5.9%] shadow-md"
      />
      <figcaption className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button type="button" onClick={download} disabled={state === "working"} className="h-11 sm:h-9">
            {state === "working" ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Download aria-hidden="true" />
            )}
            {state === "working" ? "Preparing PNG…" : "Download PNG"}
          </Button>
          <Button asChild variant="outline" className="h-11 sm:h-9">
            <a href={verifyUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              Open verify page
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Show this card or its QR code to prove your membership. Scanning the code opens your verify page, which shows
          only your name, level and status.
        </p>
        <p role="status" className="sr-only">
          {state === "saved" ? `Card saved as ${fileName}.` : ""}
        </p>
      </figcaption>
      {state === "error" && (
        <Notice tone="error" className="max-w-xl">
          We could not create the PNG in this browser. Try again, or take a screenshot of the card.
        </Notice>
      )}
    </figure>
  );
}
