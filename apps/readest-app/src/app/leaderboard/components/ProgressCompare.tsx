import clsx from 'clsx';
import React from 'react';
import { PiArrowDownBold, PiArrowUpBold, PiMinusBold } from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import { formatDelta, type SelfCompare } from '@/libs/leaderboard';

interface ProgressCompareProps {
  /** The viewer's this-week vs last-week active reading time. */
  selfCompare: SelfCompare;
}

/**
 * Personal-progress line (P0 #6): "compare with yourself, not just the crowd".
 *
 * Renders one of three states from `selfCompare`:
 *  - has a last-week baseline => "vs last week ↑X% / ↓X% / flat".
 *  - first week with activity  => "New this week" (no baseline to divide by).
 *  - nothing read either week  => an encouraging nudge.
 *
 * E-ink: direction is carried by an ARROW + TEXT, never by colour alone
 * (DESIGN §8). The colour tint is a `not-eink:` enhancement only; under e-ink
 * the row stays legible in plain ink with the icon + label doing the work.
 */
const ProgressCompare: React.FC<ProgressCompareProps> = ({ selfCompare }) => {
  const _ = useTranslation();
  const { thisWeekMs, prevWeekMs } = selfCompare;
  const { pct, direction } = formatDelta(thisWeekMs, prevWeekMs);

  // No baseline last week.
  if (prevWeekMs <= 0) {
    // Some reading this week but none last week => genuine new activity.
    if (thisWeekMs > 0) {
      return (
        <div className='border-base-200 bg-base-100 eink-bordered text-base-content/70 flex items-center justify-center gap-1.5 rounded-full border px-3 py-1 text-xs'>
          <PiArrowUpBold
            className='not-eink:text-primary h-3.5 w-3.5 shrink-0'
            aria-hidden='true'
          />
          <span>{_('New this week')}</span>
        </div>
      );
    }
    // Nothing read this week either => an encouraging nudge.
    return (
      <div className='border-base-200 bg-base-100 eink-bordered text-base-content/60 flex items-center justify-center gap-1.5 rounded-full border px-3 py-1 text-xs'>
        <span>{_("Haven't started this week — open a book.")}</span>
      </div>
    );
  }

  const isUp = direction === 'up';
  const isDown = direction === 'down';
  const Icon = isUp ? PiArrowUpBold : isDown ? PiArrowDownBold : PiMinusBold;
  const magnitude = Math.abs(pct ?? 0);

  return (
    <div className='border-base-200 bg-base-100 eink-bordered text-base-content/70 flex items-center justify-center gap-1.5 rounded-full border px-3 py-1 text-xs'>
      <Icon
        className={clsx(
          'h-3.5 w-3.5 shrink-0',
          isUp && 'not-eink:text-success',
          isDown && 'not-eink:text-error',
        )}
        aria-hidden='true'
      />
      <span>
        {direction === 'flat'
          ? _('Same as last week')
          : isUp
            ? _('Up {{pct}}% vs last week', { pct: magnitude })
            : _('Down {{pct}}% vs last week', { pct: magnitude })}
      </span>
    </div>
  );
};

export default ProgressCompare;
