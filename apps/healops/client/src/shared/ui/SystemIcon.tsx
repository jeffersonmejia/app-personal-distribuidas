type IconName = 'server' | 'database' | 'check' | 'warning' | 'question' | 'refresh' | 'moon' | 'sun' | 'person' | 'exit' | 'shield' | 'workflow' | 'eye' | 'bell' | 'lock' | 'chart' | 'bars' | 'arrow-right' | 'clock' | 'cube' | 'pulse'

export function SystemIcon({ name, size = 22 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'clock' && <><circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" /></>}
    {name === 'cube' && <><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5M12 12 3 7M12 12v10M7.5 4.5l9 5" /></>}
    {name === 'pulse' && <path d="M2 12h5l3-8 4 16 3-8h5" />}
    {name === 'arrow-right' && <path d="M4 12h16m-6-6 6 6-6 6" />}
    {name === 'sun' && <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>}
    {name === 'person' && <><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a8 8 0 0 1 16 0v1" /></>}
    {name === 'bars' && <><rect x="3" y="13" width="4" height="8" rx="1.2" /><rect x="10" y="8" width="4" height="13" rx="1.2" /><rect x="17" y="3" width="4" height="18" rx="1.2" /></>}
    {name === 'eye' && <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}
    {name === 'bell' && <><path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5l-2 3ZM10 21h4M12 2v2" /></>}
    {name === 'lock' && <><rect x="5" y="10" width="14" height="11" rx="3" /><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3" /></>}
    {name === 'chart' && <><path d="M4 3v17h17" /><circle cx="9" cy="13" r="1" /><circle cx="13" cy="8" r="1" /><circle cx="18" cy="11" r="1" /><circle cx="17" cy="4" r="1" /></>}
    {name === 'shield' && <><path d="m12 3 8 3v6c0 4.5-4 7.6-8 9-4-1.4-8-4.5-8-9V6l8-3Z" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>}
    {name === 'workflow' && <><rect x="9" y="2" width="6" height="5" rx="1.5" /><rect x="2" y="17" width="7" height="5" rx="1.5" /><rect x="15" y="17" width="7" height="5" rx="1.5" /><path d="M12 7v5M5.5 17v-5h13v5" /></>}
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
