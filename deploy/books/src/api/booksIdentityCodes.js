export function booksIdentityCodes(context, orgId) {
  const membership = (context?.orgs || []).find((row) => String(row.orgId) === String(orgId));
  return {
    organisationCode: String(membership?.org?.code || '').trim(),
    userCode: String(context?.user?.code || '').trim(),
  };
}
