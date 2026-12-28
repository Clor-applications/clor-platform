import React, { useLayoutEffect } from 'react';
import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useHandoverExpiry } from './useHandoverExpiry';

afterEach(() => vi.restoreAllMocks());

it('observes a wake event as soon as the preview appears, before passive effects run', () => {
  const deadline = Date.now() + 60_000;
  const now = vi.spyOn(Date, 'now').mockReturnValue(deadline - 1);
  const expire = vi.fn();
  function Preview() {
    useHandoverExpiry(deadline, expire);
    useLayoutEffect(() => {
      now.mockReturnValue(deadline);
      window.dispatchEvent(new Event('pageshow'));
      expect(expire).toHaveBeenCalledTimes(1);
    }, []);
    return null;
  }
  const view = render(<Preview />);
  document.dispatchEvent(new Event('visibilitychange'));
  view.unmount();
  window.dispatchEvent(new Event('focus'));
  expect(expire).toHaveBeenCalledTimes(1);
});
