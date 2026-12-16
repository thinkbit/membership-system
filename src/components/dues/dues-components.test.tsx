import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Amount } from "./amount";
import { InvoiceStatusBadge, PaymentStatusBadge } from "./status-badge";

/* MEM-06-4: shared status badges (plain words, icon never the only cue) and ₱ amounts. */

const text = (html: string) => html.replace(/<[^>]+>/g, "");

describe("PaymentStatusBadge", () => {
  it.each([
    ["pending", "Waiting for review"],
    ["confirmed", "Confirmed"],
    ["rejected", "Rejected"],
  ] as const)("shows %s as %s with a hidden icon", (status, label) => {
    const html = renderToStaticMarkup(<PaymentStatusBadge status={status} />);
    expect(text(html)).toBe(label);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });
});

describe("InvoiceStatusBadge", () => {
  it.each([
    ["open", "Unpaid"],
    ["paid", "Paid"],
    ["waived", "Waived"],
    ["void", "Cancelled"],
  ] as const)("shows %s as %s", (status, label) => {
    expect(text(renderToStaticMarkup(<InvoiceStatusBadge status={status} />))).toBe(label);
  });
});

describe("Amount", () => {
  it("shows ₱ with 2 decimals, tabular digits, never wrapped", () => {
    const html = renderToStaticMarkup(<Amount centavos={123450} className="font-semibold" />);
    expect(text(html)).toBe("₱1,234.50");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("whitespace-nowrap");
    expect(html).toContain("font-semibold");
  });
});
