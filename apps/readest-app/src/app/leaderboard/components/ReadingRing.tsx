import clsx from 'clsx';
import React from 'react';

interface ReadingRingProps {
  /** Progress fraction in [0, 1]. Clamped internally. */
  fraction: number;
  /** Centerpiece — usually the big time number + unit. */
  children: React.ReactNode;
  className?: string;
}

/**
 * A plain SVG progress ring (stroke-dasharray based) for the weekly reading
 * headline. We hand-roll an SVG instead of daisyui's `radial-progress` because
 * `radial-progress` paints with `conic-gradient`, which DESIGN.md §8 flags as
 * e-ink incompatible (no gradients). A 1px-friendly stroked circle renders
 * crisply on both color themes and e-ink.
 *
 * RTL: a circle has no logical edges, so no `ps-/pe-` concerns. The track +
 * indicator are concentric and direction-agnostic.
 */
const ReadingRing: React.FC<ReadingRingProps> = ({ fraction, children, className }) => {
  const clamped = Number.isFinite(fraction) ? Math.min(Math.max(fraction, 0), 1) : 0;
  const size = 160;
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped);

  return (
    <div className={clsx('relative inline-flex items-center justify-center', className)}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className='-rotate-90'
        role='img'
        aria-hidden='true'
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill='none'
          className='stroke-base-300'
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill='none'
          className='stroke-primary'
          strokeWidth={stroke}
          strokeLinecap='round'
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <div className='absolute inset-0 flex flex-col items-center justify-center'>{children}</div>
    </div>
  );
};

export default ReadingRing;
