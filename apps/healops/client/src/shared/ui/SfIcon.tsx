import type { SVGProps } from 'react'

export type SfIconName =
  | 'person'
  | 'lock'
  | 'eye'
  | 'eyeSlash'
  | 'shieldCheck'
  | 'sun'
  | 'moon'
  | 'waveform'
  | 'server'
  | 'bolt'
  | 'sliders'

interface SfIconProps extends SVGProps<SVGSVGElement> {
  name: SfIconName
  size?: number
}

export function SfIcon({ name, size = 18, className, ...rest }: SfIconProps) {
  const shared = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'currentColor',
    'aria-hidden': true as const,
    className: className ? `sf-icon ${className}` : 'sf-icon',
    ...rest,
  }

  switch (name) {
    // SF Symbol: person.fill
    case 'person':
      return (
        <svg {...shared}>
          <circle cx="12" cy="7.6" r="4.1" />
          <path d="M4.5 19.6c0-3.55 3.35-5.85 7.5-5.85s7.5 2.3 7.5 5.85c0 .77-.63 1.4-1.4 1.4H5.9c-.77 0-1.4-.63-1.4-1.4Z" />
        </svg>
      )
    // SF Symbol: lock.fill
    case 'lock':
      return (
        <svg {...shared}>
          <path d="M8.75 10V7.75a3.25 3.25 0 1 1 6.5 0V10h1.5V7.75a4.75 4.75 0 1 0-9.5 0V10h1.5Z" />
          <rect x="5" y="9.75" width="14" height="11.25" rx="3.25" />
        </svg>
      )
    // SF Symbol: eye.fill
    case 'eye':
      return (
        <svg {...shared}>
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12 5.25c-4.7 0-8.45 2.95-10.1 6.28-.24.48-.24 1.06 0 1.54C3.55 16.4 7.3 19.35 12 19.35s8.45-2.95 10.1-6.28c.24-.48.24-1.06 0-1.54C20.45 8.2 16.7 5.25 12 5.25Zm0 10.35a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6Z"
          />
          <circle cx="12" cy="12.3" r="1.75" />
        </svg>
      )
    // SF Symbol: eye.slash.fill
    case 'eyeSlash':
      return (
        <svg {...shared}>
          <path d="M3.53 2.47a.75.75 0 0 0-1.06 1.06l2.63 2.63C3.54 7.45 2.34 9.1 1.65 10.7c-.24.55-.24 1.18 0 1.73C3.3 16.15 7.1 19 12 19c1.9 0 3.65-.45 5.18-1.22l3.29 3.29a.75.75 0 1 0 1.06-1.06l-18-18Zm8.47 13a3.3 3.3 0 0 1-3.3-3.3c0-.54.13-1.05.36-1.5l4.44 4.44c-.45.23-.96.36-1.5.36Z" />
          <path d="M12 5c-1.37 0-2.66.24-3.83.67l2.22 2.22A3.3 3.3 0 0 1 15.3 12c0 .44-.08.85-.24 1.24l3.55 3.55c1.56-1.2 2.79-2.82 3.55-4.36.24-.55.24-1.18 0-1.73C20.5 7.45 16.7 5 12 5Z" />
        </svg>
      )
    // SF Symbol: checkmark.shield.fill
    case 'shieldCheck':
      return (
        <svg {...shared}>
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12.64 2.45a1.5 1.5 0 0 0-1.28 0L4.86 5.4A1.5 1.5 0 0 0 4 6.76v4.64c0 5.05 3.24 8.95 7.55 10.45.29.1.61.1.9 0C16.76 20.35 20 16.45 20 11.4V6.76a1.5 1.5 0 0 0-.86-1.36l-6.5-2.95Zm3.44 7.48a.95.95 0 0 0-1.34-1.34l-3.7 3.7-1.6-1.6a.95.95 0 0 0-1.34 1.34l2.27 2.27a.95.95 0 0 0 1.34 0l4.37-4.37Z"
          />
        </svg>
      )
    // SF Symbol: sun.max.fill
    case 'sun':
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="4.5" />
          <path d="M12 2.25a.9.9 0 0 1 .9.9v1.6a.9.9 0 1 1-1.8 0v-1.6a.9.9 0 0 1 .9-.9Zm0 16.1a.9.9 0 0 1 .9.9v1.6a.9.9 0 1 1-1.8 0v-1.6a.9.9 0 0 1 .9-.9ZM2.25 12a.9.9 0 0 1 .9-.9h1.6a.9.9 0 1 1 0 1.8h-1.6a.9.9 0 0 1-.9-.9Zm16.1 0a.9.9 0 0 1 .9-.9h1.6a.9.9 0 1 1 0 1.8h-1.6a.9.9 0 0 1-.9-.9ZM5.1 5.1a.9.9 0 0 1 1.28 0l1.13 1.13a.9.9 0 1 1-1.28 1.28L5.1 6.38a.9.9 0 0 1 0-1.28Zm11.39 11.39a.9.9 0 0 1 1.28 0l1.13 1.13a.9.9 0 1 1-1.28 1.28l-1.13-1.13a.9.9 0 0 1 0-1.28Zm2.41-11.39a.9.9 0 0 1 0 1.28l-1.13 1.13a.9.9 0 1 1-1.28-1.28L17.62 5.1a.9.9 0 0 1 1.28 0ZM7.51 16.49a.9.9 0 0 1 0 1.28L6.38 18.9a.9.9 0 1 1-1.28-1.28l1.13-1.13a.9.9 0 0 1 1.28 0Z" />
        </svg>
      )
    // SF Symbol: moon.fill
    case 'moon':
      return (
        <svg {...shared}>
          <path d="M19.85 14.72a.75.75 0 0 0-.9-.97 6.75 6.75 0 0 1-8.7-8.7.75.75 0 0 0-.97-.9A8.5 8.5 0 1 0 19.85 14.72Z" />
        </svg>
      )
    // SF Symbol: waveform.path.ecg
    case 'waveform':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.75 12h3.6l2.15-5.5 3.1 11 2.45-6.5 1.85 1h5.35" />
        </svg>
      )
    // SF Symbol: server.rack
    case 'server':
      return (
        <svg {...shared}>
          <path fillRule="evenodd" clipRule="evenodd" d="M5.7 4h12.6A2.2 2.2 0 0 1 20.5 6.2v2.4a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2V6.2A2.2 2.2 0 0 1 5.7 4Zm1.55 2.4a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm3.1 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" />
          <path fillRule="evenodd" clipRule="evenodd" d="M5.7 13.2h12.6a2.2 2.2 0 0 1 2.2 2.2v2.4a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2v-2.4a2.2 2.2 0 0 1 2.2-2.2Zm1.55 2.4a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm3.1 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" opacity="0.82" />
        </svg>
      )
    // SF Symbol: bolt.fill
    case 'bolt':
      return (
        <svg {...shared}>
          <path d="M13.3 2.5a.8.8 0 0 0-1.45-.15L4.6 12.6a.8.8 0 0 0 .65 1.26h5.1l-1.65 7.64a.8.8 0 0 0 1.45.62l8.25-10.72a.8.8 0 0 0-.64-1.28h-5.15l.69-7.62Z" />
        </svg>
      )
    // SF Symbol: slider.horizontal.3
    case 'sliders':
      return (
        <svg {...shared}>
          <rect x="3.5" y="5.75" width="17" height="2" rx="1" opacity="0.45" />
          <circle cx="9" cy="6.75" r="2.4" />
          <rect x="3.5" y="11" width="17" height="2" rx="1" opacity="0.45" />
          <circle cx="15.5" cy="12" r="2.4" />
          <rect x="3.5" y="16.25" width="17" height="2" rx="1" opacity="0.45" />
          <circle cx="10.5" cy="17.25" r="2.4" />
        </svg>
      )
  }
}
