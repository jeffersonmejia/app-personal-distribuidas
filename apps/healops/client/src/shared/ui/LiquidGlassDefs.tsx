export function LiquidGlassDefs() {
  return (
    <svg className="liquid-svg-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <filter id="ios-liquid-glass" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.009 0.009" numOctaves="2" seed="7" result="noise" />
          <feGaussianBlur in="noise" stdDeviation="4" result="smoothNoise" />
          <feDisplacementMap in="SourceGraphic" in2="smoothNoise" scale="10" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <filter id="ios-liquid-lens" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.007 0.007" numOctaves="2" seed="3" result="lensNoise" />
          <feGaussianBlur in="lensNoise" stdDeviation="5" result="smoothLens" />
          <feDisplacementMap in="SourceGraphic" in2="smoothLens" scale="16" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  )
}
