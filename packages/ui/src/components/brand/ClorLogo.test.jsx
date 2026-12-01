import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ClorLogo from './ClorLogo.jsx';
import AppLogo from './AppLogo.jsx';

const src = (ui) => render(ui).container.querySelector('img')?.getAttribute('src') || '';

describe('CLOR logo tone', () => {
  it('uses the standard artwork by default and the reverse artwork on a dark bar', () => {
    const dark = src(<ClorLogo />);
    const light = src(<ClorLogo tone="light" />);
    expect(dark).not.toBe('');
    expect(light).not.toBe('');
    expect(light).not.toBe(dark);
  });

  it('keeps the same size in both tones', () => {
    const a = render(<ClorLogo size={13} />).container.querySelector('img');
    const b = render(<ClorLogo size={13} tone="light" />).container.querySelector('img');
    expect([b.getAttribute('width'), b.getAttribute('height')]).toEqual([a.getAttribute('width'), a.getAttribute('height')]);
  });

  it('passes the tone through the app lockup', () => {
    expect(src(<AppLogo name="Admin center" tone="light" />)).toBe(src(<ClorLogo size={13} tone="light" />));
    expect(src(<AppLogo name="People" />)).toBe(src(<ClorLogo size={13} />));
  });
});
