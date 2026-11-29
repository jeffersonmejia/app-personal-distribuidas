type IconName = 'server' | 'database' | 'check' | 'warning' | 'question' | 'refresh' | 'moon' | 'exit'

export function SystemIcon({ name, size = 22 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'server' && <><rect x="4" y="3" width="16" height="18" rx="4" /><path d="M4 12h16M8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4" /></>}
    {name === 'database' && <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>}
    {name === 'check' && <><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></>}
    {name === 'warning' && <><path d="m10.2 4.2-8 13.5A2 2 0 0 0 4 21h16a2 2 0 0 0 1.8-3.3l-8-13.5a2.1 2.1 0 0 0-3.6 0Z" /><path d="M12 9v5M12 17.3h.01" /></>}
    {name === 'question' && <><circle cx="12" cy="12" r="9" /><path d="M9.5 8.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 2.2M12 16.5h.01" /></>}
    {name === 'refresh' && <><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6" /></>}
    {name === 'moon' && <path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z" />}
    {name === 'exit' && <><path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7M10 12h12m-4-4 4 4-4 4" /></>}
  </svg>
}
