import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import { CircleNotch } from '@phosphor-icons/react';

/**
 * MetalButton — the single primary action role ("Записаться").
 * Material is custom CSS (.btn-metal); behaviour is a native <button>/<a>
 * so keyboard, focus and disabled semantics are the platform's own.
 */
type MetalProps = ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; icon?: ReactNode };
export const MetalButton = forwardRef<HTMLButtonElement, MetalProps>(function MetalButton(
  { loading, icon, children, className = '', disabled, ...rest }, ref) {
  return (
    <button ref={ref} className={`btn btn-metal ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <CircleNotch size={20} weight="bold" className="spin" aria-hidden="true" /> : icon}
      <span>{children}</span>
    </button>
  );
});

export function MetalLink({ icon, children, className = '', ...rest }: LinkProps & { icon?: ReactNode }) {
  return (
    <Link className={`btn btn-metal ${className}`} {...rest}>
      {icon}
      <span>{children}</span>
    </Link>
  );
}
