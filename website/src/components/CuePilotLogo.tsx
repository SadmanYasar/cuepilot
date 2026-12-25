import React from 'react';

export function CuePilotLogo({
  size = 28,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  const id = React.useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={`cp-bg-${id}`} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#818CF8" />
          <stop offset="52%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#2E2A72" />
        </linearGradient>
        <radialGradient id={`cp-glow-${id}`} cx="72%" cy="28%" r="36%">
          <stop offset="0%" stopColor="#34D399" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#cp-bg-${id})`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#cp-glow-${id})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="15.25" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" />
      <path d="M20 15.5L47.5 31L33.2 35.8L28.5 49.5L20 15.5Z" fill="#FFFFFF" />
      <circle cx="44.5" cy="19.5" r="5" fill="#2AD198" stroke="#FFFFFF" strokeWidth="1.75" />
    </svg>
  );
}
