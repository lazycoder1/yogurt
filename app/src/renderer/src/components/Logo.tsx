import tile from '../../../../build/icons/128x128.png'
import { productName } from '../../../shared/project'
import { MARK, MARK_FIT, WORD } from '../../../shared/logo'

/** The Yogurt mark. */
export function Logo({ size = 28, className = 'text-accent' }: { size?: number; className?: string }) {
  return (
    <svg data-testid="logo" role="img" aria-label={productName} width={size} height={size} viewBox="0 0 100 100" className={`shrink-0 ${className}`}>
      <path fill="currentColor" fillRule="evenodd" transform={MARK_FIT} d={MARK} />
    </svg>
  )
}

/** The mark with the name next to it, as on the website. Sized by its height. */
export function Wordmark({ height = 32 }: { height?: number }) {
  return (
    <svg data-testid="wordmark" role="img" aria-label={productName} height={height} width={height * 144 / 32} viewBox="0 0 144 32" fillRule="evenodd" className="shrink-0">
      <path fill="var(--accent)" transform="translate(0 4) scale(1)" d={MARK} />
      <path className="fill-ink" transform="translate(31 24.1) scale(1)" d={WORD} />
    </svg>
  )
}

/** The app tile used by the call prompt and its onboarding illustration. */
export function AppIcon({ className }: { className: string }) {
  return <picture className={className}>
    <source media="(prefers-color-scheme: dark)" srcSet="./prompt-icon-dark.png" />
    <img src={tile} alt="" className="size-full" />
  </picture>
}
