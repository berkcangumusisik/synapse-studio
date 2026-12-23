import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/** One screen: a title that says what it is for, optional tabs, then its content. */
export function Page({ title, body, actions, children, wide }: { title: string; body?: string; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`page ${wide ? 'page--wide' : ''}`}>
      <header className="page__head">
        <div>
          <h2 className="page__title">{title}</h2>
          {body && <p className="page__body">{body}</p>}
        </div>
        {actions && <div className="page__actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** What a screen shows before there is anything in it: what it does and the one thing to do first. */
export function EmptyState({ icon, title, body, children }: { icon: IconName; title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="blank">
      <span className="blank__icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <p className="blank__title">{title}</p>
      {body && <p className="blank__body">{body}</p>}
      {children && <div className="blank__actions">{children}</div>}
    </div>
  );
}
