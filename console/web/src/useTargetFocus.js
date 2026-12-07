import { useEffect } from 'react';

/** Give a direct link the same keyboard starting point as opening the item in the page. */
export default function useTargetFocus(id, available) {
  useEffect(() => {
    if (id && available) document.getElementById(id)?.focus();
  }, [id, available]);
}
