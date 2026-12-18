/**
 * The sign-in panel's picture: a member card in front of two more, with its QR code, a member
 * avatar and the "Active" check that the public verify page shows. It sits on the blue panel
 * (--mark), so it uses the panel's colours plus the green and violet accents. Decorative.
 */
export function BrandArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 260" aria-hidden="true" focusable="false" className={className}>
      <g opacity="0.2">
        <rect
          x="58"
          y="18"
          width="232"
          height="146"
          rx="16"
          fill="var(--mark-foreground)"
          transform="rotate(-9 174 91)"
        />
      </g>
      <g opacity="0.35">
        <rect
          x="70"
          y="40"
          width="232"
          height="146"
          rx="16"
          fill="var(--mark-foreground)"
          transform="rotate(-4 186 113)"
        />
      </g>
      <g transform="rotate(2 196 150)">
        <rect x="86" y="74" width="232" height="146" rx="16" fill="var(--card)" />
        <rect x="86" y="74" width="232" height="40" rx="16" fill="var(--brand-tint)" />
        <rect x="86" y="98" width="232" height="16" fill="var(--brand-tint)" />
        <circle cx="106" cy="88" r="3" fill="var(--brand)" />
        <circle cx="106" cy="96" r="3" fill="var(--money)" />
        <circle cx="106" cy="104" r="3" fill="var(--people)" />
        <rect x="118" y="89" width="90" height="10" rx="5" fill="var(--brand-ink)" />
        <circle cx="122" cy="150" r="20" fill="var(--people-tint)" />
        <circle cx="122" cy="145" r="7" fill="var(--av-skin-2)" />
        <path d="M108 168c2-8 8-12 14-12s12 4 14 12z" fill="var(--people)" />
        <rect x="152" y="134" width="84" height="10" rx="5" fill="var(--foreground)" opacity="0.75" />
        <rect x="152" y="152" width="58" height="8" rx="4" fill="var(--muted-foreground)" opacity="0.5" />
        <rect x="104" y="190" width="132" height="6" rx="3" fill="var(--brand)" />
        <rect x="104" y="190" width="40" height="6" rx="3" fill="var(--money)" />
        <g fill="var(--foreground)">
          <rect x="252" y="130" width="50" height="50" rx="4" fill="none" stroke="var(--foreground)" strokeWidth="3" />
          <rect x="259" y="137" width="12" height="12" rx="1" />
          <rect x="283" y="137" width="12" height="12" rx="1" />
          <rect x="259" y="161" width="12" height="12" rx="1" />
          <rect x="278" y="158" width="6" height="6" />
          <rect x="288" y="166" width="7" height="7" />
          <rect x="278" y="168" width="5" height="5" />
        </g>
      </g>
      <g transform="translate(300 52)">
        <circle r="26" fill="var(--money)" />
        <path
          d="M-11 0l7 7 14-15"
          fill="none"
          stroke="var(--mark-foreground)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
