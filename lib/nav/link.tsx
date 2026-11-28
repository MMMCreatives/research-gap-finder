import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { isSpaUrl, navigate } from './index';

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string;
  replace?: boolean;
  scroll?: boolean;
  /** Accepted for API parity; Astro's prefetch (astro.config.mjs) handles public pages. */
  prefetch?: boolean | null;
};

/** An anchor that navigates inside the workspace SPA without a page load, and normally elsewhere. */
export default function Link({ href, replace, scroll, prefetch: _prefetch, onClick, ...rest }: Props) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (rest.target && rest.target !== '_self') return;
    if (rest.download !== undefined) return;
    if (!isSpaUrl(href)) return;
    event.preventDefault();
    navigate(href, { replace, scroll });
  }
  return <a href={href} onClick={handleClick} {...rest} />;
}
