import React, { useEffect, useState } from 'react';
import { AppLoading } from '../components/ui/AppLoading';

// A dashboard starts its data requests on mount. Show the same loading card
// without waiting for a second Suspense reveal after the shell has appeared.
// Only the JS module is shared. Each mount still reads its own company data.
export function dashboardScreen(load) {
  let ready;
  let pending;
  function download() {
    pending ??= load().then(module => {
      ready = module.default;
      return ready;
    }).catch(error => {
      pending = undefined;
      throw error;
    });
    return pending;
  }

  function Dashboard(props) {
    const [Screen, setScreen] = useState(() => ready);
    const [failure, setFailure] = useState(null);
    useEffect(() => {
      if (Screen) return undefined;
      let active = true;
      download().then(
        component => { if (active) setScreen(() => component); },
        error => { if (active) setFailure(error); },
      );
      return () => { active = false; };
    }, [Screen]);
    if (failure) throw failure;
    return Screen ? <Screen {...props} /> : <AppLoading />;
  }
  Dashboard.preload = () => download().catch(() => {});
  return Dashboard;
}
