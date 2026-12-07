import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, CircleHelp, Cpu, Keyboard, LifeBuoy, ListChecks, Mail, MessageCircle, Send, Sparkles } from '@ui/components/ui/lineIcons';

import { requestOpenHelp } from '@platform/context';

import { Menu, MenuItem, MenuLink, MenuPanel, MenuSeparator, MenuTrigger } from '@ui/components/ui/Menu';
import { operator } from '@platform/operator';
import AskSupport, { STATUS_URL } from './AskSupport';
import WhatsNew, { useWhatsNew } from './WhatsNew';

/* Round 38 picks live outside Books, which keeps its own Help menu. */
const inBooks = () => typeof document !== 'undefined' && document.documentElement.dataset.palette === 'indigo';

/**
 * Help and contact, from the bar every app shares.
 *
 * Until now the product had no way to reach anyone: a pilot company stuck on
 * a reader at 9 a.m. had nowhere to click. The guides are always here; the
 * email and WhatsApp rows appear once the operator has set them
 * (VITE_CONTACT_EMAIL, VITE_SUPPORT_WHATSAPP), so nothing is shown that
 * nobody answers.
 */
const digits = (s) => String(s || '').replace(/\D/g, '');

/**
 * `variant="rail"` draws it as a rail item (icon over a label) at the foot of
 * a split rail; `icon` lets the app give it its own icon set.
 */
export default function HelpMenu({ variant = 'bar', icon: Icon = null }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const trigger = useRef(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!asking && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [asking]);
  const picks = !inBooks();
  /* Round 67: What's new, with a dot on Help while a note is unread (never Books). */
  const news = useWhatsNew(picks);
  const [reading, setReading] = useState(null);
  const dot = picks && news.unseen > 0;
  const openNews = () => {
    setOpen(false);
    setReading(news.notes);
    news.markSeen();
  };
  const whatsapp = digits(operator.supportWhatsapp);
  const email = operator.contactEmail;
  return (
    <>
    <Menu open={open} onOpenChange={setOpen}>
      {variant === 'rail' ? (
        <MenuTrigger ref={trigger} className="ui-split-mod r67-help-trigger" aria-label={dot ? 'Help and support, something new to read' : 'Help and support'} title="Help and support">
          {Icon ? <Icon size={20} aria-hidden="true" /> : <CircleHelp size={20} aria-hidden="true" />}
          <span>Help</span>
          {dot ? <span className="r67-dot" aria-hidden="true" /> : null}
        </MenuTrigger>
      ) : (
        <MenuTrigger ref={trigger} className="ui-icon-btn r67-help-trigger" aria-label={dot ? 'Help and support, something new to read' : 'Help and support'} title="Help and support">
          <CircleHelp size={16} aria-hidden="true" />
          {dot ? <span className="r67-dot" aria-hidden="true" /> : null}
        </MenuTrigger>
      )}
      {/* From the rail's foot it opens beside the rail, not over it; from the bar it hangs under its button. */}
      <MenuPanel aria-label="Help and support" minWidth={248} zIndex="var(--z-platform-menu)" side={variant === 'rail' ? 'right' : 'bottom'} align="end">
        <MenuItem onClick={() => requestOpenHelp('welcome')}>
          <BookOpen size={16} aria-hidden="true" /> Help centre
        </MenuItem>
        <MenuItem onClick={() => requestOpenHelp('setup')}>
          <ListChecks size={16} aria-hidden="true" /> Set up your company
        </MenuItem>
        <MenuItem onClick={() => requestOpenHelp('readers')}>
          <Cpu size={16} aria-hidden="true" /> Connect machines and other tools
        </MenuItem>
        <MenuItem disabled>
          <Keyboard size={16} aria-hidden="true" /> Search anywhere
          <kbd className="ui-menu-kbd ml-auto text-xs">{/Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘K' : 'Ctrl K'}</kbd>
        </MenuItem>
        <MenuSeparator />
        <MenuLink href={STATUS_URL} target="_blank" rel="noopener">
          <LifeBuoy size={16} aria-hidden="true" /> CLOR service status
        </MenuLink>
        {picks ? (
          <>
            <MenuItem onClick={() => { setOpen(false); setAsking(true); }}>
              <Send size={16} aria-hidden="true" /> Ask CLOR support
            </MenuItem>
            <MenuItem onClick={openNews}>
              <Sparkles size={16} aria-hidden="true" /> What’s new
              {dot ? (
                <>
                  <span className="r67-dot r67-dot--inline ml-auto" aria-hidden="true" />
                  <span className="sr-only">, {news.unseen} new</span>
                </>
              ) : null}
            </MenuItem>
          </>
        ) : null}
        {whatsapp || email ? <MenuSeparator /> : null}
        {whatsapp ? (
          <MenuLink href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener">
            <MessageCircle size={16} aria-hidden="true" /> WhatsApp us
          </MenuLink>
        ) : null}
        {email ? (
          <MenuLink href={`mailto:${email}`}>
            <Mail size={16} aria-hidden="true" /> {email}
          </MenuLink>
        ) : null}
      </MenuPanel>
    </Menu>
    {asking ? <AskSupport onClose={() => { restoreFocus.current = true; setAsking(false); }} /> : null}
    {reading ? <WhatsNew notes={reading} onClose={() => setReading(null)} /> : null}
    </>
  );
}
