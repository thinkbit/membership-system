import { StandalonePage } from "@/components/standalone-page";

/** Centered layout for the officer 2FA screens (outside the app shell, like /login). */
export default function MfaLayout({ children }: LayoutProps<"/mfa">) {
  return <StandalonePage width="md">{children}</StandalonePage>;
}
