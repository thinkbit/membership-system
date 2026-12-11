import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/*
 * MEM-06-4: the confirm, reject and waive buttons name the invoice number (and ask for
 * confirmation in a dialog), and the member's proof form offers the phone camera as well as the
 * gallery / files picker. Server actions are mocked: only the markup is checked here.
 */

vi.mock("@/app/(app)/o/[slug]/payments/actions", () => ({ reviewPayment: vi.fn() }));
vi.mock("@/app/(app)/o/[slug]/invoices/actions", () => ({ waiveInvoice: vi.fn() }));
vi.mock("@/app/(app)/invoices/actions", () => ({ submitPaymentProof: vi.fn() }));

const { ReviewPaymentForm } = await import("./review-payment-form");
const { WaiveInvoiceForm } = await import("../invoices/waive-invoice-form");
const { PaymentProofForm } = await import("@/app/(app)/invoices/payment-proof-form");

const ID = "11111111-1111-4111-8111-111111111111";
const text = (html: string) => html.replace(/<[^>]+>/g, "");
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({ tag: m[0], name: text(m[1]) }));

describe("ReviewPaymentForm", () => {
  const html = renderToStaticMarkup(
    <ReviewPaymentForm
      slug="sample-club"
      paymentId={ID}
      memberName="Ana Sample"
      invoiceNo="INV-00012"
      amountLabel="₱1,234.50"
      confirmEffect="Ana Sample becomes active until 31 Dec 2027."
    />,
  );

  it("names the invoice and member on Confirm and Reject", () => {
    const names = buttons(html).map((b) => b.name);
    expect(names).toContain("Confirm payment for INV-00012 from Ana Sample");
    expect(names).toContain("Reject payment for INV-00012 from Ana Sample");
  });

  it("does not submit straight away: both buttons open the confirmation dialog", () => {
    for (const b of buttons(html)) expect(b.tag).toContain('type="button"');
  });

  it("labels the reason field with the invoice number", () => {
    expect(html).toMatch(/<label[^>]*for="reason-[^"]+"[^>]*>Reason for rejecting INV-00012/);
  });
});

describe("WaiveInvoiceForm", () => {
  const html = renderToStaticMarkup(
    <WaiveInvoiceForm slug="sample-club" invoiceId={ID} invoiceNo="INV-00034" memberName="Ben Sample" amountLabel="₱500.00" />,
  );

  it("names the invoice on the Waive button, which opens a dialog instead of submitting", () => {
    const [waive] = buttons(html);
    expect(waive.name).toBe("Waive INV-00034");
    expect(waive.tag).toContain('type="button"');
    expect(waive.tag).toContain('aria-haspopup="dialog"');
  });
});

describe("PaymentProofForm", () => {
  const html = renderToStaticMarkup(<PaymentProofForm invoiceId={ID} invoiceNo="INV-00056" balanceCentavos={70000} />);

  it("asks for the amount paid, starting at the balance (MEM-06-5)", () => {
    const input = new RegExp(`<input[^>]*id="amount-${ID}"[^>]*>`).exec(html)?.[0] ?? "";
    expect(input).toContain('name="amount"');
    expect(input).toContain('value="700.00"');
    expect(input).toContain('inputMode="decimal"');
    expect(html).toMatch(new RegExp(`<label[^>]*for="amount-${ID}"[^>]*>Amount you paid \\(₱\\)</label>`));
    expect(html).toContain("Up to ₱700.00, the balance of INV-00056");
  });

  it("offers the gallery / files picker with JPG, PNG and PDF", () => {
    const input = new RegExp(`<input[^>]*id="proof-${ID}"[^>]*>`).exec(html)?.[0] ?? "";
    expect(input).toContain('type="file"');
    expect(input).toContain('name="proof"');
    expect(input).toContain("image/jpeg");
    expect(input).toContain("application/pdf");
    expect(html).toMatch(new RegExp(`<label[^>]*for="proof-${ID}"[^>]*>[\\s\\S]*?Choose screenshot or file`));
  });

  it("offers the back camera on phones", () => {
    const input = new RegExp(`<input[^>]*id="proof_camera-${ID}"[^>]*>`).exec(html)?.[0] ?? "";
    expect(input).toContain('capture="environment"');
    expect(input).toContain('accept="image/jpeg,image/png"');
    expect(input).toContain('name="proof_camera"');
    const label = new RegExp(`<label[^>]*for="proof_camera-${ID}"[^>]*>[\\s\\S]*?</label>`).exec(html)?.[0] ?? "";
    expect(label).toContain("pointer-coarse:inline-flex");
    expect(label).toContain("Take a photo");
  });

  it("names the invoice on the send button", () => {
    expect(buttons(html).find((b) => b.tag.includes('type="submit"'))?.name).toBe("Send proof for INV-00056");
  });
});
