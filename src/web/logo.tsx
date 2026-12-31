/** A circle that is almost closed around a dot: mostly me. The arc is 290 of 360 degrees, starting at the top. */
export const Mark = ({ size = 26 }: { size?: number }) => (
  <svg className="logo-mark" aria-hidden="true" width={size} height={size} viewBox="0 0 48 48"><circle cx="24" cy="24" r="19" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeDasharray="96 24" transform="rotate(-90 24 24)" /><circle cx="24" cy="24" r="7" fill="currentColor" /></svg>
);
export const Logo = () => <span className="logo" translate="no"><Mark /><span>mostly<b>me</b></span></span>;
