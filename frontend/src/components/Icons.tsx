interface IconProps {
  size?: number
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 16 16',
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
})

export const ArrowUp = ({ size = 15 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M8 13V3.5M8 3.5 4 7.5M8 3.5l4 4" />
  </svg>
)

export const Stop = ({ size = 15 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="4.5" y="4.5" width="7" height="7" rx="1.5" fill="currentColor" stroke="none" />
  </svg>
)

export const Library = ({ size = 15 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M3 2.5h4v11H3zM9 2.5h4v11H9zM3 6h4M9 6h4" />
  </svg>
)

export const Panel = ({ size = 15 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M10 3v10" />
  </svg>
)

export const Close = ({ size = 15 }: IconProps) => (
  <svg {...base(size)}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </svg>
)

export const Upload = ({ size = 15 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M8 10.5V3M8 3 5 6M8 3l3 3M2.5 10v2a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-2" />
  </svg>
)

export const Trash = ({ size = 14 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.6 9a1 1 0 0 0 1 1h4.8a1 1 0 0 0 1-1L12 4" />
  </svg>
)

export const Refresh = ({ size = 14 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M13.5 8a5.5 5.5 0 1 1-1.7-3.97M13.5 2v3h-3" />
  </svg>
)
