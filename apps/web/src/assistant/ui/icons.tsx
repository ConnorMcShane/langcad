// Icons for the assistant. Same grid and stroke as ui/Icon.tsx, kept here so the shared icon set stays untouched.

import type { ReactNode } from 'react';

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const SendIcon = () => (
  <Svg>
    <path d="M8 13V3.5M3.8 7.2 8 3l4.2 4.2" />
  </Svg>
);

export const StopIcon = () => (
  <Svg>
    <rect x="4" y="4" width="8" height="8" rx="1.2" fill="currentColor" stroke="none" />
  </Svg>
);

export const PaperclipIcon = () => (
  <Svg>
    <path d="M10.6 6.9 7 10.5a2.1 2.1 0 0 1-3-3L9.1 5a1.4 1.4 0 0 1 2 2L7.6 10.5a.7.7 0 0 1-1-1l3.3-3.3" />
  </Svg>
);

export const ClearIcon = () => (
  <Svg>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.2h5.8l.6-8.2" />
  </Svg>
);

export const CloudIcon = () => (
  <Svg>
    <path d="M5 12.5h6.2a2.8 2.8 0 0 0 .3-5.6A4 4 0 0 0 4.5 6.5 2.6 2.6 0 0 0 5 12.5z" />
  </Svg>
);

export const RetryIcon = () => (
  <Svg>
    <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.8v2.6h-2.6" />
  </Svg>
);
