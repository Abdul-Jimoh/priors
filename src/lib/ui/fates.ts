import type { Fate } from '../fates/classify';
import { RULES } from '../fates/classify';

/** How each fate is named, coloured and explained on the page, in the order the record lists them. */
export const FATES: { fate: Fate; label: string; color: string; meaning: string }[] = [
  {
    fate: 'collapsed-within-a-day',
    label: 'Fell within a day',
    color: 'var(--fate-collapsed)',
    meaning: `Its price fell ${Math.round((1 - RULES.collapseFraction) * 100)}% or more within ${RULES.collapseWithinSeconds / 3600} hours of launch, and never came back.`,
  },
  {
    fate: 'liquidity-pulled',
    label: 'Liquidity removed',
    color: 'var(--fate-pulled)',
    meaning: `At least $${RULES.pulledMinUsd.toLocaleString('en-US')} was taken out of its pools, and less than ${Math.round(RULES.pulledRemainingFraction * 100)}% of that remains.`,
  },
  {
    fate: 'never-took-off',
    label: 'Never took off',
    color: 'var(--fate-never)',
    meaning: `It never left its launch curve and traded less than $${RULES.neverTookOffMaxVolumeUsd.toLocaleString('en-US')} in its whole life.`,
  },
  {
    fate: 'faded',
    label: 'Faded',
    color: 'var(--fate-faded)',
    meaning: `Less than $${RULES.stillTradingMinVolume24hUsd.toLocaleString('en-US')} traded in the last day.`,
  },
  {
    fate: 'far-below-peak',
    label: 'Far below its peak',
    color: 'var(--fate-below)',
    meaning: `Still trading $${RULES.stillTradingMinVolume24hUsd.toLocaleString('en-US')}+ a day, but ${Math.round((1 - RULES.collapseFraction) * 100)}% or more below its highest price.`,
  },
  {
    fate: 'still-trading',
    label: 'Still trading',
    color: 'var(--fate-trading)',
    meaning: `$${RULES.stillTradingMinVolume24hUsd.toLocaleString('en-US')}+ traded in the last day, and less than ${Math.round((1 - RULES.collapseFraction) * 100)}% below its peak.`,
  },
  {
    fate: 'too-new',
    label: 'Too new to tell',
    color: 'var(--fate-new)',
    meaning: `Launched less than ${RULES.tooNewSeconds / 3600} hours ago.`,
  },
  {
    fate: 'not-tracked',
    label: 'No trading data',
    color: 'var(--fate-untracked)',
    meaning: 'CoinGecko has no market for it, so it most likely never traded.',
  },
];

export const fateInfo = (f: Fate) => FATES.find((x) => x.fate === f)!;
