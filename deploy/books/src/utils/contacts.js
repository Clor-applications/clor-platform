import { mobileKey, validEmail, validMobile } from './contactValidation';

export const getCustomerDisplayName = (customer) => {
  if (!customer) return '';
  return customer.displayName || customer.name || '';
};

export const getVendorDisplayName = (vendor) => {
  if (!vendor) return '';
  return vendor.displayName || vendor.name || '';
};

/**
 * Who to write to at a party.
 *
 * Both masters ask for one contact to be marked primary, and until the flag
 * existed the first row typed was the one every reminder went to — so adding an
 * accounts clerk above the person you actually deal with quietly redirected the
 * correspondence. A party with no flag keeps the old behaviour: the first
 * contact that has a name.
 */
export const primaryContactOf = (party) => {
  const rows = (Array.isArray(party?.contacts) ? party.contacts : []).filter((c) => String(c?.name || '').trim());
  if (!rows.length) return null;
  return rows.find((c) => c?.isPrimary) || rows[0];
};

/**
 * The address a message actually goes to.
 *
 * The party's own field wins where it is filled — it is the one somebody typed
 * on the master itself — and the primary contact answers for it where it is
 * not, which is the common case for a company whose "email" is a person.
 */
export const partyEmail = (party) => {
  const own = String(party?.email || '').trim();
  if (own) return own;
  return String(primaryContactOf(party)?.email || '').trim();
};

export const partyMobile = (party) => {
  const own = String(party?.mobile || party?.phone || '').trim();
  if (own) return own;
  return String(primaryContactOf(party)?.mobile || '').trim();
};

const savedMobile = raw => {
  const key = mobileKey(raw);
  return validMobile(key) ? key : String(raw || '');
};

// Older records sometimes have only a party-level phone or email. Make them
// editable in Contacts, including malformed values that need correction.
export function editableContacts(party) {
  const rows = (Array.isArray(party.contacts) ? party.contacts : []).map(row => ({ ...row, mobile: savedMobile(row.mobile) }));
  const mobile = savedMobile(party.mobile || party.phone);
  const email = String(party.email || '').trim();
  const showMobile = mobile && (!rows.length || (!validMobile(mobile) && !rows.some(row => row.mobile === mobile)));
  const showEmail = email && (!rows.length || (!validEmail(email) && !rows.some(row => row.email === email)));
  if (showMobile || showEmail) {
    const name = party.contactPerson || party.displayName || party.name || '';
    rows.push({ name: name.slice(0, 120), position: '', mobile: showMobile ? mobile : '', email: showEmail ? email : '' });
  }
  return rows.length ? rows : [{ name: '', position: '', email: '', mobile: '' }];
}

export function contactPayload(form, previous) {
  const contacts = (form.contacts || [])
    .filter(row => row.name?.trim() || row.mobile || row.email?.trim())
    .map(row => ({ ...row, name: row.name?.trim() || form.displayName.trim().slice(0, 120),
      email: row.email?.trim() || '' }));
  const primary = primaryContactOf({ contacts });
  const original = Array.isArray(previous?.contacts) ? previous.contacts : [];
  const ownMobile = savedMobile(previous?.mobile || previous?.phone);
  const ownEmail = previous?.email?.trim();
  // Preserve a separate business address or phone when editing an employee.
  const mobile = original.length && validMobile(ownMobile) && !original.some(c => savedMobile(c.mobile) === ownMobile)
    ? ownMobile : primary?.mobile || '';
  const email = original.length && validEmail(ownEmail) && !original.some(c => c.email?.trim() === ownEmail)
    ? ownEmail : primary?.email || '';
  return { contacts, mobile, phone: mobile, email };
}
