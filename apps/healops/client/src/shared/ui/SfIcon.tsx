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
  | 'house'
  | 'clock'
  | 'gear'
  | 'bell'
  | 'logout'
  | 'personCircle'
  | 'cpu'
  | 'memory'
  | 'checkmarkCircle'
  | 'exclamation'
  | 'plus'
  | 'chevronUpDown'
  | 'checkmark'
  | 'healopsMark'
  | 'play'
  | 'pause'
  | 'refresh'
  | 'power'
  | 'chevronLeft'
  | 'copy'
  | 'phone'
  | 'mail'
  | 'camera'
  | 'pin'
  | 'trash'
  | 'search'
  | 'accessibility'
  | 'ellipsis'
  | 'bubble'
  | 'cloudSlash'
  | 'docText'
  | 'map'
  | 'flask'
  | 'pencil'
  | 'globe'
  | 'github'
  | 'gitBranch'
  | 'terminal'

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
    // SF Symbol: house.fill
    case 'house':
      return (
        <svg {...shared}>
          <path d="M11.2 3.1a1.25 1.25 0 0 1 1.6 0l7.6 6.45a1.1 1.1 0 0 1-.71 1.95H18.5v7.25A1.75 1.75 0 0 1 16.75 20.5h-2.5a.75.75 0 0 1-.75-.75V15a1.5 1.5 0 0 0-3 0v4.75a.75.75 0 0 1-.75.75h-2.5A1.75 1.75 0 0 1 5.5 18.75V11.5H4.31a1.1 1.1 0 0 1-.71-1.95l7.6-6.45Z" />
        </svg>
      )
    // SF Symbol: clock.fill
    case 'clock':
      return (
        <svg {...shared}>
          <path fillRule="evenodd" clipRule="evenodd" d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Zm.85 4.75a.85.85 0 1 0-1.7 0v5.1c0 .29.15.56.4.72l3.4 2.15a.85.85 0 1 0 .9-1.44l-3-1.9V7.25Z" />
        </svg>
      )
    // SF Symbol: gearshape.fill
    case 'gear':
      return (
        <svg {...shared}>
          <path fillRule="evenodd" clipRule="evenodd" d="M10.45 2.75a1.55 1.55 0 0 1 3.1 0l.26 1.55a7.3 7.3 0 0 1 1.88.78l1.28-.9a1.55 1.55 0 0 1 2.2 2.2l-.9 1.28c.34.59.6 1.22.78 1.88l1.55.26a1.55 1.55 0 0 1 0 3.1l-1.55.26a7.3 7.3 0 0 1-.78 1.88l.9 1.28a1.55 1.55 0 0 1-2.2 2.2l-1.28-.9a7.3 7.3 0 0 1-1.88.78l-.26 1.55a1.55 1.55 0 0 1-3.1 0l-.26-1.55a7.3 7.3 0 0 1-1.88-.78l-1.28.9a1.55 1.55 0 0 1-2.2-2.2l.9-1.28a7.3 7.3 0 0 1-.78-1.88l-1.55-.26a1.55 1.55 0 0 1 0-3.1l1.55-.26c.18-.66.44-1.29.78-1.88l-.9-1.28a1.55 1.55 0 0 1 2.2-2.2l1.28.9c.59-.34 1.22-.6 1.88-.78l.26-1.55ZM12 8.75a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 0 0 0-6.5Z" />
        </svg>
      )
    // SF Symbol: bell.fill
    case 'bell':
      return (
        <svg {...shared}>
          <path d="M12 2.5a1.25 1.25 0 0 1 1.25 1.25v.42A6.5 6.5 0 0 1 18.5 10.5v3.55l1.2 1.6a.9.9 0 0 1-.72 1.45H5.02a.9.9 0 0 1-.72-1.45l1.2-1.6V10.5a6.5 6.5 0 0 1 5.25-6.33v-.42A1.25 1.25 0 0 1 12 2.5Zm-2.6 16h5.2a2.6 2.6 0 0 1-5.2 0Z" />
        </svg>
      )
    // SF Symbol: rectangle.portrait.and.arrow.right
    case 'logout':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13.5 16.5v1.75A2.25 2.25 0 0 1 11.25 20.5h-4.5A2.25 2.25 0 0 1 4.5 18.25V5.75A2.25 2.25 0 0 1 6.75 3.5h4.5A2.25 2.25 0 0 1 13.5 5.75V7.5" />
          <path d="M10.5 12h9" />
          <path d="m16.75 8.75 3.25 3.25-3.25 3.25" />
        </svg>
      )
    // SF Symbol: person.crop.circle.fill
    case 'personCircle':
      return (
        <svg {...shared}>
          <path fillRule="evenodd" clipRule="evenodd" d="M12 2.25a9.75 9.75 0 1 0 0 19.5 9.75 9.75 0 0 0 0-19.5Zm0 4.35a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2Zm-5.45 10.6a7.3 7.3 0 0 0 10.9 0c-.82-2.05-2.95-3.3-5.45-3.3s-4.63 1.25-5.45 3.3Z" />
        </svg>
      )
    // SF Symbol: cpu.fill
    case 'cpu':
      return (
        <svg {...shared}>
          <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" />
          <path d="M9.5 2.5a.8.8 0 0 1 .8.8v2H8.7v-2a.8.8 0 0 1 .8-.8Zm5 0a.8.8 0 0 1 .8.8v2h-1.6v-2a.8.8 0 0 1 .8-.8Zm-5 16.2h1.6v2a.8.8 0 1 1-1.6 0v-2Zm5 0h1.6v2a.8.8 0 1 1-1.6 0v-2ZM2.5 9.5a.8.8 0 0 1 .8-.8h2v1.6h-2a.8.8 0 0 1-.8-.8Zm0 5a.8.8 0 0 1 .8-.8h2v1.6h-2a.8.8 0 0 1-.8-.8Zm16.2-5.8h2a.8.8 0 1 1 0 1.6h-2V8.7Zm0 5h2a.8.8 0 1 1 0 1.6h-2v-1.6Z" />
        </svg>
      )
    // SF Symbol: memorychip.fill
    case 'memory':
      return (
        <svg {...shared}>
          <path fillRule="evenodd" clipRule="evenodd" d="M5.5 6.25A2.25 2.25 0 0 1 7.75 4h8.5a2.25 2.25 0 0 1 2.25 2.25v11.5A2.25 2.25 0 0 1 16.25 20h-8.5a2.25 2.25 0 0 1-2.25-2.25V6.25Zm3 2.5a.75.75 0 0 0-.75.75v5c0 .41.34.75.75.75h7a.75.75 0 0 0 .75-.75v-5a.75.75 0 0 0-.75-.75h-7Z" />
        </svg>
      )
    // SF Symbol: checkmark.circle.fill
    case 'checkmarkCircle':
      return (
        <svg {...shared}>
          <path fillRule="evenodd" clipRule="evenodd" d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Zm4.18 7.43a.9.9 0 0 0-1.28-1.28l-3.95 3.96-1.85-1.85a.9.9 0 1 0-1.28 1.28l2.5 2.49a.9.9 0 0 0 1.27 0l4.59-4.6Z" />
        </svg>
      )
    // SF Symbol: exclamationmark.triangle.fill
    case 'exclamation':
      return (
        <svg {...shared}>
          <path fillRule="evenodd" clipRule="evenodd" d="M10.45 3.9a1.8 1.8 0 0 1 3.1 0l7.55 13.1A1.8 1.8 0 0 1 19.55 19.7H4.45a1.8 1.8 0 0 1-1.55-2.7l7.55-13.1ZM12 8.75a.9.9 0 0 0-.9.9v3.6a.9.9 0 1 0 1.8 0v-3.6a.9.9 0 0 0-.9-.9Zm0 7.9a1.05 1.05 0 1 0 0-2.1 1.05 1.05 0 0 0 0 2.1Z" />
        </svg>
      )
    // SF Symbol: plus
    case 'plus':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      )
    // SF Symbol: chevron.up.chevron.down
    case 'chevronUpDown':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m8.25 9.25 3.75-3.75 3.75 3.75" />
          <path d="m8.25 14.75 3.75 3.75 3.75-3.75" />
        </svg>
      )
    // SF Symbol: checkmark
    case 'checkmark':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5.5 12.5 4.25 4.25 8.75-9.5" />
        </svg>
      )
    case 'healopsMark':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.5 5.25v13.5M18.5 5.25v13.5M5.5 12h3.4l1.65-3.6 2.45 7.2 1.6-3.6h3.9" />
        </svg>
      )
    // SF Symbol: play.fill
    case 'play':
      return (
        <svg {...shared} fill="currentColor">
          <path d="M7.5 5.65c0-1.08 1.18-1.74 2.1-1.18l9.8 6.02a1.38 1.38 0 0 1 0 2.36l-9.8 6.02c-.92.56-2.1-.1-2.1-1.18V5.65Z" />
        </svg>
      )
    // SF Symbol: arrow.clockwise
    case 'refresh':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19.25 12a7.25 7.25 0 1 1-2.12-5.13L19.5 9.25" />
          <path d="M19.5 4.75v4.5h-4.5" />
        </svg>
      )
    // SF Symbol: power
    case 'power':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.15" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3.75v7.5" />
          <path d="M16.95 6.45a7.25 7.25 0 1 1-9.9 0" />
        </svg>
      )
    // SF Symbol: chevron.left
    case 'chevronLeft':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="m14.75 6.25-5.75 5.75 5.75 5.75" />
        </svg>
      )
    // SF Symbol: doc.on.doc
    case 'copy':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="8.75" y="8.75" width="10.5" height="11.5" rx="2.5" />
          <path d="M5.75 15.25H5a2.25 2.25 0 0 1-2.25-2.25V5.75A2.25 2.25 0 0 1 5 3.5h7.25a2.25 2.25 0 0 1 2.25 2.25v.75" />
        </svg>
      )
    // SF Symbol: phone.fill
    case 'phone':
      return (
        <svg {...shared} fill="currentColor">
          <path d="M6.62 3.5h2.4c.64 0 1.2.43 1.36 1.05l.68 2.62c.13.5-.04 1.03-.44 1.36l-1.35 1.12a12.3 12.3 0 0 0 5.08 5.08l1.12-1.35c.33-.4.86-.57 1.36-.44l2.62.68c.62.16 1.05.72 1.05 1.36v2.4c0 .84-.68 1.52-1.52 1.52C10.5 18.9 5.1 13.5 5.1 5.02 5.1 4.18 5.78 3.5 6.62 3.5Z" />
        </svg>
      )
    // SF Symbol: envelope.fill
    case 'mail':
      return (
        <svg {...shared} fill="currentColor">
          <path d="M4.5 5.5h15A2.5 2.5 0 0 1 22 8v8a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 16V8a2.5 2.5 0 0 1 2.5-2.5Zm0 2.02v.2l7.5 4.69 7.5-4.69v-.2a.5.5 0 0 0-.5-.52H5a.5.5 0 0 0-.5.52Z" />
        </svg>
      )
    // SF Symbol: camera.fill
    case 'camera':
      return (
        <svg {...shared} fill="currentColor">
          <path d="M9.1 4.5h5.8c.58 0 1.1.33 1.35.85l.65 1.15h2.6A2.5 2.5 0 0 1 22 9v8.5A2.5 2.5 0 0 1 19.5 20h-15A2.5 2.5 0 0 1 2 17.5V9a2.5 2.5 0 0 1 2.5-2.5h2.6l.65-1.15c.25-.52.77-.85 1.35-.85ZM12 9.5a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 0 0 0-7.5Z" />
        </svg>
      )
    // SF Symbol: mappin.and.ellipse
    case 'pin':
      return (
        <svg {...shared} fill="currentColor">
          <path d="M12 2.5a6.75 6.75 0 0 0-6.75 6.75c0 4.65 5.42 10.67 6.13 11.43a.85.85 0 0 0 1.24 0c.71-.76 6.13-6.78 6.13-11.43A6.75 6.75 0 0 0 12 2.5Zm0 9.25a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z" />
        </svg>
      )
    // SF Symbol: trash.fill
    case 'trash':
      return (
        <svg {...shared} fill="currentColor">
          <path d="M9.5 3.5a1.5 1.5 0 0 0-1.42 1.03L7.75 5.5H4.5a.9.9 0 0 0 0 1.8h.78l.95 11.9A2.5 2.5 0 0 0 8.72 21.5h6.56a2.5 2.5 0 0 0 2.49-2.3l.95-11.9h.78a.9.9 0 1 0 0-1.8h-3.25l-.33-.97A1.5 1.5 0 0 0 14.5 3.5h-5Zm.7 5.75a.8.8 0 0 1 .8.75l.25 7a.8.8 0 1 1-1.6.06l-.25-7a.8.8 0 0 1 .8-.81Zm3.6 0a.8.8 0 0 1 .8.81l-.25 7a.8.8 0 1 1-1.6-.06l.25-7a.8.8 0 0 1 .8-.75Z" />
        </svg>
      )
    // SF Symbol: pause.fill
    case 'pause':
      return (
        <svg {...shared} fill="currentColor">
          <rect x="6" y="4.5" width="4.4" height="15" rx="1.6" />
          <rect x="13.6" y="4.5" width="4.4" height="15" rx="1.6" />
        </svg>
      )
    // SF Symbol: magnifyingglass
    case 'search':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="10.75" cy="10.75" r="6.25" />
          <path d="m19.5 19.5-4.1-4.1" />
        </svg>
      )
    // SF Symbol: accessibility
    case 'accessibility':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9.25" />
          <circle cx="12" cy="7.5" r="1.15" fill="currentColor" stroke="none" />
          <path d="M7.5 10.6c1.5.5 3 .75 4.5.75s3-.25 4.5-.75" />
          <path d="M12 11.4v3.1m0 0-2.1 3.7m2.1-3.7 2.1 3.7" />
        </svg>
      )
    // SF Symbol: ellipsis
    case 'ellipsis':
      return (
        <svg {...shared} fill="currentColor">
          <circle cx="5.5" cy="12" r="1.85" />
          <circle cx="12" cy="12" r="1.85" />
          <circle cx="18.5" cy="12" r="1.85" />
        </svg>
      )
    // SF Symbol: bubble.left.fill
    case 'bubble':
      return (
        <svg {...shared}>
          <path d="M12 4.25c-4.97 0-9 3.28-9 7.33 0 1.88.87 3.6 2.3 4.91-.15 1.1-.68 2.13-1.48 2.88a.55.55 0 0 0 .44.94c1.66-.17 3.16-.79 4.35-1.63 1.07.33 2.21.51 3.39.51 4.97 0 9-3.28 9-7.33S16.97 4.25 12 4.25Z" />
        </svg>
      )
    // SF Symbol: icloud.slash
    case 'cloudSlash':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 3l18 18" />
          <path d="M9.6 6.2A5.5 5.5 0 0 1 17.5 11h.5a3.75 3.75 0 0 1 2.9 6.13" />
          <path d="M16.5 18.5H6.8a4.3 4.3 0 0 1-.83-8.52" />
        </svg>
      )
    // SF Symbol: doc.text.fill
    case 'docText':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 3.75h6.75L18.5 8.5v11.75a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5V5.25A1.5 1.5 0 0 1 7 3.75Z" />
          <path d="M13.5 3.75V8.5h5" />
          <path d="M8.75 12.25h6.5M8.75 15.75h6.5" />
        </svg>
      )
    // SF Symbol: map
    case 'map':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.5 6.2 9 4l6 2.2 5.5-2.2v13.8L15 20l-6-2.2-5.5 2.2V6.2Z" />
          <path d="M9 4v13.8M15 6.2V20" />
        </svg>
      )
    // SF Symbol: flask
    case 'flask':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9.25 3.75h5.5" />
          <path d="M10.25 3.75v5.1L5.7 16.9a2.1 2.1 0 0 0 1.82 3.15h8.96a2.1 2.1 0 0 0 1.82-3.15l-4.55-8.05v-5.1" />
          <path d="M7.8 14.75h8.4" />
        </svg>
      )
    // SF Symbol: pencil
    case 'pencil':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16.86 3.94a2.12 2.12 0 0 1 3 3L8.25 18.55 4 19.75l1.2-4.25L16.86 3.94Z" />
          <path d="m14.75 6.05 3.2 3.2" />
        </svg>
      )
    // SF Symbol: globe
    case 'globe':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.8 12h16.4" />
          <path d="M12 3.5c2.6 2.3 4 5.3 4 8.5s-1.4 6.2-4 8.5c-2.6-2.3-4-5.3-4-8.5s1.4-6.2 4-8.5Z" />
        </svg>
      )
    // Brand: GitHub mark
    case 'github':
      return (
        <svg {...shared} fill="currentColor">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12 2.25a9.75 9.75 0 0 0-3.08 19c.49.09.67-.21.67-.47v-1.7c-2.72.59-3.29-1.15-3.29-1.15-.44-1.13-1.09-1.43-1.09-1.43-.89-.61.07-.6.07-.6.98.07 1.5 1.01 1.5 1.01.87 1.5 2.29 1.06 2.85.81.09-.63.34-1.06.62-1.31-2.17-.25-4.46-1.09-4.46-4.84 0-1.07.38-1.94 1.01-2.63-.1-.25-.44-1.24.1-2.59 0 0 .82-.26 2.68 1a9.35 9.35 0 0 1 4.88 0c1.86-1.26 2.68-1 2.68-1 .54 1.35.2 2.34.1 2.59.63.69 1.01 1.56 1.01 2.63 0 3.76-2.29 4.59-4.47 4.83.35.3.66.9.66 1.81v2.68c0 .26.18.57.68.47A9.75 9.75 0 0 0 12 2.25Z"
          />
        </svg>
      )
    // Git branch
    case 'gitBranch':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="7" cy="6" r="2.25" />
          <circle cx="7" cy="18" r="2.25" />
          <circle cx="17" cy="8.5" r="2.25" />
          <path d="M7 8.25v7.5" />
          <path d="M17 10.75a5.5 5.5 0 0 1-5.5 5.5H9.25" />
        </svg>
      )
    // SF Symbol: terminal
    case 'terminal':
      return (
        <svg {...shared} fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.25" y="4.5" width="17.5" height="15" rx="3" />
          <path d="m7.75 9.5 2.75 2.5-2.75 2.5" />
          <path d="M12.5 14.5h3.75" />
        </svg>
      )
  }
}
