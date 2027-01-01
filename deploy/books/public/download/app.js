(function () {
  var APPS = {
    attendance: { name: 'CLOR Attendance', blurb: 'The app for employees: punch in at your work site, see your days, apply for leave, ask to fix a day, and approve your team’s requests. HR works on the web.', portal: true,
      hint: 'Sign in with your company code, employee code and password. First time: tap First time and use the activation code from HR.' },
    payroll: { name: 'CLOR Payroll', blurb: 'Approve pay runs, read payslips and release payments from your phone — the same app as the web.', portal: true,
      hint: 'Sign in with your CLOR login; employees use their company code, employee code and password.' },
    accounting: { name: 'CLOR Accounting', blurb: 'Invoices, bills and the ledger in your pocket — the same app as the web.', portal: false,
      hint: 'Sign in with your CLOR login.' },
  };
  var app = location.hostname.split('.')[0];
  if (app === 'books') app = 'accounting';
  if (!Object.hasOwn(APPS, app)) {
    document.getElementById('apk-meta').textContent = 'Open the download page from Books, Payroll or Attendance.';
    return;
  }
  if (location.hostname.split('.')[0] === 'books') APPS.accounting.name = 'CLOR Books';
  var a = APPS[app];
  document.title = 'Get ' + a.name;
  document.getElementById('app-name').textContent = a.name;
  document.getElementById('app-blurb').textContent = a.blurb;
  document.getElementById('signin-hint').textContent = a.hint;
  document.getElementById('app-icon').hidden = false;
  document.getElementById('app-icon').src = '/icons/' + app + '-192.png';
  document.getElementById('favicon').href = '/icons/' + app + '-192.png';
  if (!a.portal) document.getElementById('portal-note').remove();
  else document.querySelector('#portal-note a').textContent = location.hostname + '/#/portal';
  Array.prototype.forEach.call(document.querySelectorAll('.host'), function (el) { el.textContent = location.hostname; });
  var base = 'https://clor-downloads.pages.dev';
  var apk = document.getElementById('apk');
  var meta = document.getElementById('apk-meta');
  fetch(base + '/clor-' + app + '-latest.json', { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
    .then(function (j) {
      if (j.app !== app || j.apk !== 'clor-' + app + '-latest.apk' ||
          typeof j.version !== 'string' || !j.version.trim() ||
          typeof j.builtAt !== 'string' || !Number.isFinite(Date.parse(j.builtAt))) {
        throw new Error('Invalid release');
      }
      apk.href = base + '/' + j.apk;
      apk.removeAttribute('aria-disabled');
      meta.textContent = 'Version ' + j.version + ' · built ' + new Date(j.builtAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    })
    .catch(function () { meta.textContent = 'Unable to verify the Android build. Reload to retry or use the browser.'; });
})();
