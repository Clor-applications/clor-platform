const apps = {
  attendance: {
    name: 'CLOR Attendance',
    blurb: 'Punch in at your work site, see your days, apply for leave, ask to fix a day, and approve your team’s requests. HR works on the web.',
    hint: 'Sign in with your company code, employee code and password. First time: use the activation code from HR.',
    portal: true,
  },
  payroll: {
    name: 'CLOR Payroll',
    blurb: 'Approve pay runs, read payslips and release payments from your phone.',
    hint: 'Sign in with your CLOR login. Employees use their company code, employee code and password.',
    portal: true,
  },
  accounting: {
    name: 'CLOR Books',
    blurb: 'Invoices, bills and the ledger in your pocket.',
    hint: 'Sign in with your CLOR login.',
    portal: false,
  },
};

const hostApp = location.hostname.split('.')[0];
const appId = hostApp === 'books' ? 'accounting' : Object.hasOwn(apps, hostApp) ? hostApp : 'attendance';
const app = apps[appId];
const icon = `/icons/${appId}-192.png?v=b2`;

document.title = `Get ${app.name}`;
document.getElementById('app-name').textContent = app.name;
document.getElementById('app-blurb').textContent = app.blurb;
document.getElementById('signin-hint').textContent = app.hint;
document.getElementById('app-icon').src = icon;
document.getElementById('favicon').href = icon;
if (!app.portal) document.getElementById('portal-note').remove();
document.querySelectorAll('.host').forEach((element) => { element.textContent = location.hostname; });

const releaseUrl = `https://clor-downloads.pages.dev/clor-${appId}-latest`;
const apk = document.getElementById('apk');
const meta = document.getElementById('apk-meta');

try {
  const response = await fetch(`${releaseUrl}.json`, { cache: 'no-store' });
  if (!response.ok) throw new Error('Release information is unavailable');
  const release = await response.json();
  if (release.app !== appId || !release.version) throw new Error('Release information is incomplete');

  const builtAt = new Date(release.builtAt);
  const date = Number.isNaN(builtAt.getTime()) ? '' : ` · built ${builtAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  apk.href = `${releaseUrl}.apk`;
  apk.removeAttribute('aria-disabled');
  meta.textContent = `Version ${release.version}${date}`;
} catch {
  meta.textContent = 'Couldn’t check the Android download. Refresh this page or use the browser version.';
}
